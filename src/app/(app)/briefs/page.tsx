"use client";

import { Check, Clapperboard, Copy, Download, Ellipsis, LoaderCircle, PenLine, Plus, Printer, Sparkles, Trash2, Undo2, WandSparkles } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import useSWR from "swr";
import { SchoolDot, SchoolTag, StatusPill } from "@/components/brand";
import { LanguageChoice, PlatformToggles, defaultLanguage } from "@/components/idea-sheet";
import { MediaLightbox, MediaPicker, MediaTile } from "@/components/media";
import { useApp, useRefresh } from "@/components/providers";
import { PageHeader } from "@/components/shell";
import { Button, Confirm, EmptyState, Field, Input, Markdown, Menu, MenuItem, MenuSeparator, Modal, Notice, Pill, Segmented, Select, Skeleton, Textarea } from "@/components/ui";
import type { Brief, EventItem, Idea, MediaItem, Platform } from "@/lib/types";
import { BRIEF_DELIVERABLES } from "@/lib/constants";
import { api, attempt, copyText, downloadBlob, slugify } from "@/lib/client";
import { cn } from "@/lib/cn";
import { shortDate, timeAgo } from "@/lib/format";

// ---- New brief ------------------------------------------------------------------------------

function NewBrief({ open, eventId, ideaId, onClose, onCreated }: { open: boolean; eventId: string | null; ideaId: string | null; onClose: () => void; onCreated: (brief: Brief) => void }) {
  const { boot, current } = useApp();
  const [form, setForm] = React.useState({ school_id: "", event_id: "", idea_id: "", title: "", deliverable: "reel", platforms: ["instagram", "facebook"] as Platform[], deadline: "", wishes: "", language: "", media_ids: [] as string[] });
  const [busy, setBusy] = React.useState(false);
  const { data: idea } = useSWR<Idea>(open && ideaId ? `ideas/${ideaId}` : null);
  const { data: preset } = useSWR<{ event: EventItem }>(open && eventId ? `events/${eventId}` : null);
  const { data: events } = useSWR<EventItem[]>(open && form.school_id ? `events?school=${form.school_id}&when=all` : null);

  React.useEffect(() => {
    if (open) setForm({ school_id: current?.id ?? boot.schools[0]?.id ?? "", event_id: "", idea_id: "", title: "", deliverable: "reel", platforms: ["instagram", "facebook"], deadline: "", wishes: "", language: "", media_ids: [] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  React.useEffect(() => {
    if (open && preset?.event) setForm((value) => ({ ...value, school_id: preset.event.school_id, event_id: preset.event.id }));
  }, [open, preset]);
  React.useEffect(() => {
    if (!open || !idea) return;
    setForm((value) => ({
      ...value,
      school_id: idea.school_id,
      event_id: idea.event_id ?? "",
      idea_id: idea.id,
      title: idea.title,
      media_ids: idea.media_ids,
      deliverable: idea.phase === "teaser" ? "teaser" : idea.format === "story" ? "stories" : "reel",
      wishes: [idea.hook ? `Hook: ${idea.hook}` : "", idea.concept ?? ""].filter(Boolean).join("\n"),
    }));
  }, [open, idea]);

  const deliverable = BRIEF_DELIVERABLES.find((item) => item.id === form.deliverable) ?? BRIEF_DELIVERABLES[0];
  const submit = async () => {
    setBusy(true);
    const brief = await attempt(() =>
      api<Brief>("briefs", {
        body: { ...form, language: form.language || defaultLanguage(boot.schools.find((school) => school.id === form.school_id)), event_id: form.event_id || null, idea_id: form.idea_id || null, deadline: form.deadline || null, specs: { aspect: deliverable.aspect, duration: deliverable.duration, platforms: form.platforms } },
      }),
    );
    setBusy(false);
    if (brief) onCreated(brief);
  };

  return (
    <Modal
      open={open}
      onOpenChange={(value) => !value && onClose()}
      title="New production brief"
      description="The brain watches the footage you select, reads the event and your wishes, and writes a brief the production team can start from."
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="accent" icon={<Sparkles />} loading={busy} disabled={!form.school_id || !boot.providers.claude.set} onClick={submit}>
            Write the brief
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {!boot.providers.claude.set ? (
          <Notice tone="amber" action={<Link href="/settings?tab=models"><Button size="sm">Open settings</Button></Link>}>
            Claude writes the brief and is not connected yet.
          </Notice>
        ) : !boot.providers.gemini.set ? (
          <Notice tone="amber">Gemini is not connected, so video files will not be watched. The brief will rely on file names, photos and the event notes.</Notice>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-[170px_minmax(0,1fr)]">
          <Field label="School">
            <Segmented className="w-full" value={form.school_id} onChange={(school_id) => setForm({ ...form, school_id, event_id: "", media_ids: [] })} options={boot.schools.map((school) => ({ value: school.id, label: school.short_name }))} />
          </Field>
          <Field label="Event">
            <Select value={form.event_id} onChange={(event) => setForm({ ...form, event_id: event.target.value, media_ids: [] })}>
              <option value="">Not tied to an event</option>
              {events?.map((event) => (
                <option key={event.id} value={event.id}>
                  {event.title}
                  {event.starts_on ? ` · ${event.starts_on}` : ""}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Deliverable">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
            {BRIEF_DELIVERABLES.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={item.id === form.deliverable}
                onClick={() => setForm({ ...form, deliverable: item.id })}
                className={cn("rounded-[16px] border p-3 text-left transition-colors", item.id === form.deliverable ? "border-ink bg-ink/[0.03] shadow-[inset_0_0_0_1px_#0d0d0f]" : "border-line hover:border-line-strong")}
              >
                <span className="block text-[13px] font-medium leading-tight">{item.label}</span>
                <span className="mt-1 block text-[11.5px] leading-snug text-muted">
                  {item.aspect} · {item.duration}
                </span>
              </button>
            ))}
          </div>
        </Field>
        <Field label="What the marketing team wants" hint="Your wishes and vision for the final piece">
          <Textarea rows={5} value={form.wishes} onChange={(event) => setForm({ ...form, wishes: event.target.value })} placeholder="How should it feel? What must be in it, what must not? Any reference, music mood, opening shot, people to feature, the line it should end on." />
        </Field>
        {form.event_id ? (
          <Field label="Source footage and photos" hint="Videos are watched and logged with timecodes">
            <MediaPicker eventId={form.event_id} value={form.media_ids} onChange={(media_ids) => setForm({ ...form, media_ids })} prefer="video" max={24} />
          </Field>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_170px]">
          <Field label="Platforms">
            <PlatformToggles value={form.platforms} onChange={(platforms) => setForm({ ...form, platforms })} />
          </Field>
          <Field label="Deadline" hint="optional">
            <Input type="date" value={form.deadline} onChange={(event) => setForm({ ...form, deadline: event.target.value })} />
          </Field>
        </div>
        <Field label="Language of the brief" hint="The production team reads it in this language">
          <LanguageChoice both={false} value={form.language} school={boot.schools.find((school) => school.id === form.school_id)} onChange={(language) => setForm({ ...form, language })} />
        </Field>
        <Field label="Working title" hint="optional">
          <Input value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} placeholder={`${events?.find((event) => event.id === form.event_id)?.title ?? "Event"}: ${deliverable.label}`} />
        </Field>
      </div>
    </Modal>
  );
}

// ---- One brief ------------------------------------------------------------------------------

function BriefView({ briefId, onDeleted }: { briefId: string; onDeleted: () => void }) {
  const { schoolById } = useApp();
  const refresh = useRefresh();
  const { data: brief, mutate } = useSWR<Brief>(`briefs/${briefId}`, { refreshInterval: (latest) => (latest?.status === "generating" ? 900 : 0), keepPreviousData: false });
  const { data: eventData } = useSWR<{ media: MediaItem[] }>(brief?.event_id ? `events/${brief.event_id}` : null);
  const [editing, setEditing] = React.useState<string | null>(null);
  const [feedback, setFeedback] = React.useState("");
  const [preview, setPreview] = React.useState<MediaItem | null>(null);
  const [confirm, setConfirm] = React.useState(false);
  const wasGenerating = React.useRef(false);
  const scroller = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!brief) return;
    if (wasGenerating.current && brief.status !== "generating") void refresh("briefs", "overview", "ideas", "events");
    wasGenerating.current = brief.status === "generating";
  }, [brief, refresh]);

  // Keep the newest text in view while the brief is being written.
  React.useEffect(() => {
    if (brief?.status === "generating" && scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight;
  }, [brief?.content, brief?.status]);

  if (!brief) return <Skeleton className="h-full min-h-[420px] rounded-[24px]" />;
  const generating = brief.status === "generating";
  const deliverable = BRIEF_DELIVERABLES.find((item) => item.id === brief.deliverable);
  const sources = (eventData?.media ?? []).filter((item) => brief.media_ids.includes(item.id));

  const patch = async (body: Record<string, unknown>, message?: string) => {
    const next = await attempt(() => api<Brief>(`briefs/${brief.id}`, { method: "PATCH", body }));
    if (next) {
      void mutate(next, { revalidate: false });
      void refresh("briefs");
      if (message) toast.success(message);
    }
    return next;
  };
  const revise = async (text: string | null) => {
    const next = await attempt(() => api<Brief>(`briefs/${brief.id}/run`, { body: { feedback: text } }));
    if (next) void mutate(next, { revalidate: false });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="no-print mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-[21px] font-[450] tracking-[-0.02em]">{brief.title}</h2>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <SchoolTag school={schoolById(brief.school_id)} />
            <StatusPill status={brief.status} />
            {deliverable ? <Pill tone="outline" icon={<Clapperboard />}>{deliverable.label} · {brief.specs.aspect ?? deliverable.aspect}</Pill> : null}
            {brief.event_title ? <Pill tone="outline">{brief.event_title}</Pill> : null}
            {brief.deadline ? <Pill tone="amber">Due {shortDate(brief.deadline)}</Pill> : null}
            <span className="ml-1 text-[12px] text-faint">Updated {timeAgo(brief.updated_at)}</span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {editing !== null ? (
            <>
              <Button variant="ghost" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                icon={<Check />}
                onClick={async () => {
                  if (await patch({ content: editing }, "Brief saved")) setEditing(null);
                }}
              >
                Save
              </Button>
            </>
          ) : (
            <>
              <Button icon={<PenLine />} disabled={generating || !brief.content} onClick={() => setEditing(brief.content)}>
                Edit
              </Button>
              <Button icon={<Copy />} disabled={!brief.content} onClick={() => copyText(brief.content, "Brief copied")}>
                Copy
              </Button>
              <Menu
                trigger={
                  <Button variant="outline" size="icon" aria-label="More actions">
                    <Ellipsis />
                  </Button>
                }
              >
                <MenuItem icon={<Download />} disabled={!brief.content} onSelect={() => downloadBlob(new Blob([brief.content], { type: "text/markdown" }), `${slugify(brief.title)}.md`)}>
                  Download as Markdown
                </MenuItem>
                <MenuItem icon={<Printer />} disabled={!brief.content} onSelect={() => window.print()}>
                  Print or save as PDF
                </MenuItem>
                <MenuItem icon={<WandSparkles />} disabled={generating} onSelect={() => revise(null)}>
                  Write it again from scratch
                </MenuItem>
                <MenuSeparator />
                {brief.status === "final" ? (
                  <MenuItem icon={<Undo2 />} onSelect={() => patch({ status: "draft" }, "Back to draft")}>
                    Back to draft
                  </MenuItem>
                ) : (
                  <MenuItem icon={<Check />} disabled={generating || !brief.content} onSelect={() => patch({ status: "final" }, "Marked as final")}>
                    Mark as final
                  </MenuItem>
                )}
                <MenuItem icon={<Trash2 />} danger onSelect={() => setConfirm(true)}>
                  Delete brief
                </MenuItem>
              </Menu>
            </>
          )}
        </div>
      </div>

      {brief.error && !generating ? (
        <Notice tone={brief.status === "failed" ? "rose" : "amber"} className="no-print mb-3" action={brief.status === "failed" ? <Button size="sm" onClick={() => revise(null)}>Try again</Button> : undefined}>
          {brief.error}
        </Notice>
      ) : null}

      <div ref={scroller} className="print-sheet min-h-0 flex-1 overflow-y-auto rounded-[24px] border border-line bg-wash/60 p-4 sm:p-6">
        {generating ? (
          <div className="no-print mx-auto mb-4 flex max-w-[820px] items-center gap-3 rounded-2xl border border-violet-ink/10 bg-violet-wash/70 px-4 py-3 text-[13.5px] font-medium text-violet-ink">
            <LoaderCircle className="size-4 animate-spin" />
            {brief.stage ?? "Working on it"}
          </div>
        ) : null}
        {sources.length && editing === null ? (
          <div className="no-print mx-auto mb-4 max-w-[820px]">
            <div className="mb-2 text-[12px] font-medium uppercase tracking-[0.06em] text-muted">Source material reviewed</div>
            <div className="flex gap-2 overflow-x-auto pb-1">
              {sources.map((item) => (
                <MediaTile key={item.id} item={item} onOpen={() => setPreview(item)} className="w-[72px] shrink-0 rounded-[12px]" />
              ))}
            </div>
          </div>
        ) : null}
        <article className="print-sheet mx-auto max-w-[820px] rounded-[20px] border border-line bg-surface px-7 py-8 shadow-soft sm:px-12 sm:py-11">
          {editing !== null ? (
            <Textarea autoGrow value={editing} onChange={(event) => setEditing(event.target.value)} className="min-h-[520px] border-0 p-0 font-mono text-[13px] leading-relaxed shadow-none focus:shadow-none" aria-label="Brief in Markdown" />
          ) : brief.content ? (
            <>
              <Markdown>{brief.content}</Markdown>
              {generating ? <span className="mt-2 inline-block h-4 w-[7px] animate-pulse rounded-sm bg-violet" /> : null}
            </>
          ) : generating ? (
            <div className="space-y-3">
              <Skeleton className="h-8 w-2/3" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-11/12" />
              <Skeleton className="h-4 w-4/5" />
            </div>
          ) : (
            <p className="text-[14px] text-muted">This brief is empty.</p>
          )}
        </article>
        {brief.wishes && editing === null ? (
          <details className="no-print mx-auto mt-4 max-w-[820px] rounded-2xl border border-line bg-surface px-5 py-3 text-[13.5px]">
            <summary className="cursor-pointer font-medium text-ink-soft">What the marketing team asked for</summary>
            <p className="mt-2 whitespace-pre-wrap leading-relaxed text-muted">{brief.wishes}</p>
          </details>
        ) : null}
      </div>

      {editing === null ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!feedback.trim()) return;
            void revise(feedback);
            setFeedback("");
          }}
          className="no-print mt-3 flex items-center gap-2 rounded-full border border-line bg-surface p-1.5 pl-4 transition-colors focus-within:border-ink/40"
        >
          <WandSparkles className="size-4 shrink-0 text-violet-ink" />
          <input value={feedback} onChange={(event) => setFeedback(event.target.value)} disabled={generating} aria-label="Ask for a change to the brief" placeholder="Ask for a change: make it 15 seconds, open on the choir, add an interview with the Head…" className="min-w-0 flex-1 bg-transparent text-[13.5px] outline-none placeholder:text-faint" />
          <Button type="submit" size="sm" variant="soft" disabled={generating || !feedback.trim() || !brief.content}>
            Revise
          </Button>
        </form>
      ) : null}

      <MediaLightbox item={preview} onClose={() => setPreview(null)} />
      <Confirm
        open={confirm}
        onOpenChange={setConfirm}
        title="Delete this brief?"
        onConfirm={async () => {
          const done = await attempt(() => api(`briefs/${brief.id}`, { method: "DELETE" }));
          if (done) {
            toast.success("Brief deleted");
            void refresh("briefs", "overview", "ideas");
            onDeleted();
          }
        }}
      >
        “{brief.title}” will be removed for everyone.
      </Confirm>
    </div>
  );
}

// ---- Page -----------------------------------------------------------------------------------

function BriefsPage() {
  const router = useRouter();
  const search = useSearchParams();
  const { school, schoolQuery, schoolById } = useApp();
  const refresh = useRefresh();
  const briefId = search.get("brief");
  const creating = search.get("new") === "1";
  const { data: briefs } = useSWR<Brief[]>(`briefs${schoolQuery ? `?${schoolQuery}` : ""}`, { refreshInterval: (latest) => (latest?.some((brief) => brief.status === "generating") ? 2500 : 0) });

  const go = React.useCallback(
    (params: Record<string, string | null>) => {
      const next = new URLSearchParams(window.location.search);
      for (const [key, value] of Object.entries(params)) {
        if (value === null) next.delete(key);
        else next.set(key, value);
      }
      router.replace(`/briefs${next.size ? `?${next}` : ""}`, { scroll: false });
    },
    [router],
  );

  // Open the most recent brief by default so the page is never a blank canvas.
  React.useEffect(() => {
    if (!briefId && !creating && briefs?.length) go({ brief: briefs[0].id });
  }, [briefId, creating, briefs, go]);

  return (
    <>
      <PageHeader
        title="Brief Generator"
        actions={
          <Button variant="accent" icon={<Plus />} onClick={() => go({ new: "1" })}>
            New brief
          </Button>
        }
      />
      <div className="flex min-h-0 flex-1 gap-6 px-8 pb-5 pt-5 print:block print:p-0">
        <aside className="no-print flex w-[264px] shrink-0 flex-col">
          <div className="mb-2 px-1 text-[12px] font-medium text-muted">{briefs ? `${briefs.length} brief${briefs.length === 1 ? "" : "s"}` : "Briefs"}</div>
          <div className="-mr-2 min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-2">
            {!briefs ? (
              [0, 1, 2].map((i) => <Skeleton key={i} className="h-[68px] rounded-[18px]" />)
            ) : briefs.length ? (
              briefs.map((brief) => (
                <button key={brief.id} onClick={() => go({ brief: brief.id })} className={cn("flex w-full items-start gap-3 rounded-[18px] border p-3 text-left transition-colors", brief.id === briefId ? "border-ink bg-ink/[0.03]" : "border-line hover:border-line-strong")}>
                  <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-[11px] bg-amber-wash text-amber-ink">
                    <Clapperboard className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13.5px] font-medium">{brief.title}</span>
                    <span className="mt-1 flex items-center gap-1.5">
                      <StatusPill status={brief.status} />
                      {school === "all" ? <SchoolDot school={schoolById(brief.school_id)} /> : null}
                      <span className="truncate text-[11.5px] text-faint">{timeAgo(brief.updated_at)}</span>
                    </span>
                  </span>
                </button>
              ))
            ) : (
              <p className="rounded-[18px] bg-wash px-4 py-5 text-[13px] leading-relaxed text-muted">No briefs yet. Start one from an event, from a video idea in the plan, or with the button above.</p>
            )}
          </div>
        </aside>
        <div className="min-w-0 flex-1">
          {briefId ? (
            <BriefView key={briefId} briefId={briefId} onDeleted={() => go({ brief: null })} />
          ) : (
            <EmptyState className="h-full" icon={<Clapperboard />} title="Brief the production team in a minute" action={<Button variant="accent" icon={<Plus />} onClick={() => go({ new: "1" })}>New brief</Button>}>
              Pick an event, choose the footage and describe what you want. The brain watches the clips, combines them with the event's purpose and your vision, and writes an edit plan with timecodes.
            </EmptyState>
          )}
        </div>
      </div>
      <NewBrief
        open={creating}
        eventId={search.get("event")}
        ideaId={search.get("idea")}
        onClose={() => go({ new: null, event: null, idea: null })}
        onCreated={(brief) => {
          void refresh("briefs", "overview", "ideas");
          go({ new: null, event: null, idea: null, brief: brief.id });
        }}
      />
    </>
  );
}

export default function Page() {
  return (
    <React.Suspense>
      <BriefsPage />
    </React.Suspense>
  );
}
