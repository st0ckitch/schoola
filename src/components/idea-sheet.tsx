"use client";

import { Clapperboard, FileText, Sparkles, Type, X } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";
import useSWR from "swr";
import type { EventItem, Idea, MediaType, Platform, Post, School } from "@/lib/types";
import { LANGUAGE_CHOICES, MEDIA_TYPES, PHASE_LABEL, PLATFORMS } from "@/lib/constants";
import { api, attempt } from "@/lib/client";
import { cn } from "@/lib/cn";
import { FormatIcon, FormatPill, PlatformIcon, SchoolTag, StatusPill } from "./brand";
import { MediaPicker } from "./media";
import { useApp } from "./providers";
import { Button, Field, Input, Notice, Pill, Segmented, Select, Sheet, Switch, Textarea, useFieldLabel } from "./ui";

/** The language a school writes in unless told otherwise. */
export const defaultLanguage = (school?: Pick<School, "languages"> | null): string => (school?.languages?.[0] === "Georgian" ? "Georgian" : "English");

/** English, Georgian, or both in one post. An empty value shows the school's default. */
export function LanguageChoice({ value, onChange, school, both = true }: { value: string | null | undefined; onChange: (value: string) => void; school?: Pick<School, "languages"> | null; both?: boolean }) {
  const options = LANGUAGE_CHOICES.filter((choice) => both || choice.value !== "Both");
  const current = options.some((choice) => choice.value === value) ? (value as string) : defaultLanguage(school);
  return <Segmented className="w-full" value={current} onChange={onChange} options={options} />;
}

export function PlatformToggles({ value, onChange }: { value: Platform[]; onChange: (value: Platform[]) => void }) {
  const labelledBy = useFieldLabel();
  return (
    <div role="group" aria-labelledby={labelledBy} className="flex flex-wrap gap-2">
      {PLATFORMS.map((platform) => {
        const on = value.includes(platform.id);
        return (
          <button
            key={platform.id}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? (value.length > 1 ? value.filter((item) => item !== platform.id) : value) : [...value, platform.id])}
            className={cn("inline-flex h-9 items-center gap-2 rounded-full border px-3.5 text-[13px] font-medium transition-colors", on ? "border-ink bg-ink text-white" : "border-line text-muted hover:border-line-strong hover:text-ink")}
          >
            <PlatformIcon platform={platform.id} className="size-[15px]" />
            {platform.label}
          </button>
        );
      })}
    </div>
  );
}

export function FormatChoice({ value, onChange }: { value: MediaType; onChange: (value: MediaType) => void }) {
  const labelledBy = useFieldLabel();
  return (
    <div role="group" aria-labelledby={labelledBy} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {MEDIA_TYPES.map((type) => {
        const on = type.id === value;
        return (
          <button
            key={type.id}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(type.id)}
            className={cn("flex flex-col items-start rounded-[16px] border p-3 text-left transition-colors", on ? "border-ink bg-ink/[0.03] shadow-[inset_0_0_0_1px_#0d0d0f]" : "border-line hover:border-line-strong")}
          >
            <FormatIcon format={type.id} className="mb-2 size-[18px]" />
            <span className="text-[13.5px] font-medium">{type.label}</span>
            <span className="mt-0.5 text-[11.5px] leading-snug text-muted">{type.hint}</span>
          </button>
        );
      })}
    </div>
  );
}

type Draft = Partial<Pick<Idea, "title" | "format" | "platforms" | "scheduled_on" | "scheduled_time" | "hook" | "concept" | "caption_angle" | "needs_production" | "event_id" | "media_ids" | "language">>;

export function IdeaSheet({ idea, onClose, onChanged }: { idea: Idea | null; onClose: () => void; onChanged: () => void }) {
  const router = useRouter();
  const { schoolById } = useApp();
  const [draft, setDraft] = React.useState<Draft>({});
  const [busy, setBusy] = React.useState<string | null>(null);
  const { data: events } = useSWR<EventItem[]>(idea ? `events?school=${idea.school_id}&when=all` : null);

  React.useEffect(() => setDraft({}), [idea?.id]);
  if (!idea) return null;

  const merged = { ...idea, ...draft };
  const dirty = Object.keys(draft).length > 0;
  const patch = (changes: Draft) => setDraft((current) => ({ ...current, ...changes }));

  const save = async () => {
    setBusy("save");
    const saved = await attempt(() => api(`ideas/${idea.id}`, { method: "PATCH", body: draft }));
    setBusy(null);
    if (saved) {
      setDraft({});
      toast.success("Idea saved");
      onChanged();
    }
    return !!saved;
  };

  const generate = async (mode: "full" | "copy") => {
    if (dirty && !(await save())) return;
    setBusy(mode);
    const post = await attempt(() => api<Post>(`ideas/${idea.id}/post`, { body: { mode, language: merged.language || defaultLanguage(schoolById(idea.school_id)) } }));
    setBusy(null);
    if (post) {
      onChanged();
      router.push(`/studio?post=${post.id}`);
    }
  };

  const dismiss = async () => {
    setBusy("dismiss");
    const done = await attempt(() => api(`ideas/${idea.id}`, { method: "PATCH", body: { status: "dismissed" } }));
    setBusy(null);
    if (done) {
      toast.success("Idea dismissed");
      onChanged();
      onClose();
    }
  };

  const wantsBrief = merged.format === "video" || merged.needs_production;

  return (
    <Sheet
      open
      onOpenChange={(open) => !open && onClose()}
      width={680}
      title={merged.title}
      eyebrow={
        <>
          <SchoolTag school={schoolById(idea.school_id)} />
          <FormatPill format={merged.format} />
          {idea.phase ? <Pill tone="outline">{PHASE_LABEL[idea.phase]}</Pill> : null}
          <StatusPill status={idea.status} />
          {idea.origin === "ai" ? (
            <Pill tone="violet" icon={<Sparkles />}>
              Planned by the brain
            </Pill>
          ) : null}
        </>
      }
      footer={
        <>
          <Button variant="ghost" icon={<X />} loading={busy === "dismiss"} onClick={dismiss} className="text-muted">
            Dismiss
          </Button>
          <div className="flex flex-wrap justify-end gap-2">
            {dirty ? (
              <Button loading={busy === "save"} onClick={save}>
                Save changes
              </Button>
            ) : null}
            {wantsBrief ? (
              <Button icon={<Clapperboard />} onClick={() => router.push(idea.brief_id ? `/briefs?brief=${idea.brief_id}` : `/briefs?new=1&idea=${idea.id}`)}>
                {idea.brief_id ? "Open brief" : "Create brief"}
              </Button>
            ) : null}
            {idea.post_id ? (
              <Button variant="primary" icon={<FileText />} onClick={() => router.push(`/studio?post=${idea.post_id}`)}>
                Open post
              </Button>
            ) : (
              <>
                <Button icon={<Type />} loading={busy === "copy"} onClick={() => generate("copy")}>
                  Copy only
                </Button>
                <Button variant="accent" icon={<Sparkles />} loading={busy === "full"} onClick={() => generate("full")}>
                  Generate post
                </Button>
              </>
            )}
          </div>
        </>
      }
    >
      <div className="space-y-6">
        {idea.rationale ? (
          <Notice tone="violet" icon={<Sparkles />}>
            <span className="font-medium">Why this, why now.</span> {idea.rationale}
          </Notice>
        ) : null}
        <Field label="Title">
          <Input value={merged.title} onChange={(event) => patch({ title: event.target.value })} />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Date">
            <Input type="date" value={merged.scheduled_on ?? ""} onChange={(event) => patch({ scheduled_on: event.target.value || null })} />
          </Field>
          <Field label="Time">
            <Input type="time" value={merged.scheduled_time ?? ""} onChange={(event) => patch({ scheduled_time: event.target.value || null })} />
          </Field>
        </div>
        <Field label="Format">
          <FormatChoice value={merged.format} onChange={(format) => patch({ format })} />
        </Field>
        <Field label="Platforms">
          <PlatformToggles value={merged.platforms} onChange={(platforms) => patch({ platforms })} />
        </Field>
        <Field label="Language" hint="The post is written in this language">
          <LanguageChoice value={merged.language} school={schoolById(idea.school_id)} onChange={(language) => patch({ language })} />
        </Field>
        <Field label="Event">
          <Select value={merged.event_id ?? ""} onChange={(event) => patch({ event_id: event.target.value || null, media_ids: [] })}>
            <option value="">Not tied to an event</option>
            {events?.map((event) => (
              <option key={event.id} value={event.id}>
                {event.title}
                {event.starts_on ? ` (${event.starts_on})` : ""}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Hook" hint="The first line, or the first two seconds">
          <Textarea autoGrow rows={2} value={merged.hook ?? ""} onChange={(event) => patch({ hook: event.target.value })} />
        </Field>
        <Field label="Concept" hint="What the post shows and says">
          <Textarea autoGrow rows={3} value={merged.concept ?? ""} onChange={(event) => patch({ concept: event.target.value })} />
        </Field>
        <Field label="Caption angle">
          <Textarea autoGrow rows={2} value={merged.caption_angle ?? ""} onChange={(event) => patch({ caption_angle: event.target.value })} />
        </Field>
        <Field label="Media to use" hint="optional">
          <MediaPicker eventId={merged.event_id ?? null} value={merged.media_ids ?? []} onChange={(media_ids) => patch({ media_ids })} prefer={merged.format === "video" ? "video" : "image"} />
        </Field>
        <div className="flex items-center justify-between rounded-2xl border border-line px-4 py-3">
          <div>
            <div className="text-[13.5px] font-medium">Needs production</div>
            <div className="text-[12.5px] text-muted">Video has to be filmed or edited. Write a brief for the production team.</div>
          </div>
          <Switch checked={!!merged.needs_production} onCheckedChange={(needs_production) => patch({ needs_production })} label="Needs production" />
        </div>
      </div>
    </Sheet>
  );
}
