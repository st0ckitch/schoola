"use client";

import { Images, Sparkles } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import useSWR from "swr";
import type { Asset, EventItem, MediaType, Platform, Post } from "@/lib/types";
import type { VisualFonts } from "@/lib/visual-doc";
import { api, attempt } from "@/lib/client";
import { FormatChoice, LanguageChoice, PlatformToggles, defaultLanguage } from "./idea-sheet";
import { MediaPicker } from "./media";
import { PhotoChooser } from "./photo-chooser";
import { useApp } from "./providers";
import { Button, Field, Input, Modal, Notice, Segmented, Select, Textarea } from "./ui";

/** Fonts a school's visuals need: its two brand typefaces plus any uploaded font files. */
export function useVisualFonts(schoolId: string | null | undefined): VisualFonts {
  const { schoolById } = useApp();
  const school = schoolById(schoolId);
  const { data: uploaded } = useSWR<Asset[]>(schoolId ? `assets?school=${schoolId}&kind=font` : null);
  return React.useMemo(
    () => ({
      families: school ? [...new Set([school.fonts.heading, school.fonts.body])] : [],
      custom: (uploaded ?? []).map((font) => ({ family: font.label || font.name.replace(/\.[^.]+$/, ""), url: font.url })),
    }),
    [school, uploaded],
  );
}

interface Props {
  open: boolean;
  eventId?: string | null;
  onClose: () => void;
  onCreated: (post: Post) => void;
}

export function Composer({ open, eventId, onClose, onCreated }: Props) {
  const { boot, current } = useApp();
  const defaults = React.useMemo(
    () => ({
      school_id: current?.id ?? boot.schools[0]?.id ?? "",
      event_id: "",
      title: "",
      media_type: "video" as MediaType,
      mode: "full" as "full" | "copy",
      platforms: boot.settings.planner.defaultPlatforms as Platform[],
      language: "",
      direction: "",
      media_ids: [] as string[],
      graphic: false,
      scheduled_on: "",
      scheduled_time: "",
    }),
    [current, boot],
  );
  const [form, setForm] = React.useState(defaults);
  const [busy, setBusy] = React.useState(false);
  const [choosing, setChoosing] = React.useState(false);
  // While Google's picker is open this dialog steps aside, keeping what was filled in.
  const [suspended, setSuspended] = React.useState(false);
  const { data: preset } = useSWR<{ event: EventItem }>(open && eventId ? `events/${eventId}` : null);
  const { data: events } = useSWR<EventItem[]>(open && form.school_id ? `events?school=${form.school_id}&when=all` : null);

  React.useEffect(() => {
    if (open) setForm(defaults);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  React.useEffect(() => {
    if (open && preset?.event) setForm((value) => ({ ...value, school_id: preset.event.school_id, event_id: preset.event.id }));
  }, [open, preset]);

  const school = boot.schools.find((item) => item.id === form.school_id);
  // Copy goes to the engine chosen in Settings, or to the other one when only that one is connected.
  const wanted = boot.settings.models.copyProvider;
  const other = wanted === "gemini" ? "claude" : "gemini";
  const copyEngine = !boot.providers[wanted].set && boot.providers[other].set ? other : wanted;
  const copyReady = boot.providers[copyEngine].set;
  const visualReady = boot.settings.models.visualEngine === "gemini" ? boot.providers.gemini.set : boot.providers.claude.set;
  const event = events?.find((item) => item.id === form.event_id);
  // Visuals are always built on real pictures: an event without any needs some chosen first.
  const noPhotos = form.mode === "full" && !form.graphic && form.media_type !== "video" && !!event && !(event.images || event.videos) && !form.media_ids.length;
  const maxPhotos = form.media_type === "carousel" ? 8 : 4;
  const blocked = !copyReady || (form.mode === "full" && !visualReady) || noPhotos;

  const submit = async () => {
    setBusy(true);
    const post = await attempt(() =>
      api<Post>("posts", {
        body: { ...form, event_id: form.event_id || null, language: form.language || defaultLanguage(school), scheduled_on: form.scheduled_on || null, scheduled_time: form.scheduled_time || null },
      }),
    );
    setBusy(false);
    if (post) onCreated(post);
  };

  return (
    <>
    <Modal
      open={open && !suspended}
      onOpenChange={(value) => !value && onClose()}
      title="New post"
      description={`Copy is written by ${copyEngine === "gemini" ? "Gemini" : "Claude"}, the visual is designed by ${boot.settings.models.visualEngine === "gemini" ? "Gemini" : "Claude"}. Both work from the knowledge base and your playbooks.`}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="accent" icon={<Sparkles />} loading={busy} disabled={!form.school_id || blocked} onClick={submit}>
            Generate
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {!copyReady || (form.mode === "full" && !visualReady) ? (
          <Notice tone="amber" action={<Link href="/settings?tab=models"><Button size="sm">Open settings</Button></Link>}>
            {!copyReady ? "No AI engine is connected yet, so nothing can be written." : "The visual engine is not connected yet. Switch to copy only, or connect it."}
          </Notice>
        ) : noPhotos ? (
          <Notice tone="amber" action={<Button size="sm" icon={<Images />} onClick={() => setChoosing(true)}>Choose photos</Button>}>
            This event has no photos or videos yet, and visuals are always built on real pictures. Upload some, pick them from Google Drive or from the photo library, or switch to copy only.
          </Notice>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-[170px_minmax(0,1fr)]">
          <Field label="School">
            <Segmented className="w-full" value={form.school_id} onChange={(school_id) => setForm({ ...form, school_id, event_id: "", media_ids: [], language: "" })} options={boot.schools.map((item) => ({ value: item.id, label: item.short_name }))} />
          </Field>
          <Field label="Event">
            <Select value={form.event_id} onChange={(event) => setForm({ ...form, event_id: event.target.value, media_ids: [] })}>
              <option value="">Not tied to an event (the brain picks fitting photos from the library)</option>
              {events?.map((event) => (
                <option key={event.id} value={event.id}>
                  {event.title}
                  {event.starts_on ? ` · ${event.starts_on}` : ""}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Media type" hint="Your choice: the same visual then comes in every size the networks need">
          <FormatChoice value={form.media_type} onChange={(media_type) => setForm({ ...form, media_type })} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Generate">
            <Segmented
              className="w-full"
              value={form.mode}
              onChange={(mode) => setForm({ ...form, mode })}
              options={[
                { value: "full", label: form.media_type === "video" ? "Copy + cover" : "Copy + visual" },
                { value: "copy", label: "Copy only" },
              ]}
            />
          </Field>
          <Field label="Language">
            <LanguageChoice value={form.language} school={school} onChange={(language) => setForm({ ...form, language })} />
          </Field>
        </div>
        <Field label="Platforms" hint="A separate caption is written for each">
          <PlatformToggles value={form.platforms} onChange={(platforms) => setForm({ ...form, platforms })} />
        </Field>
        <Field label="Direction" hint="optional">
          <Textarea rows={3} value={form.direction} onChange={(event) => setForm({ ...form, direction: event.target.value })} placeholder="What should this post do? Anything it must mention, the angle you want, who it is for." />
        </Field>
        {form.media_type !== "video" ? (
          <Field label="Visual" hint={form.graphic ? "brand colour, shapes and the school's patterns; no photo" : "built on real photos"}>
            <Segmented
              className="w-full"
              value={form.graphic ? "graphic" : "photo"}
              onChange={(value) => setForm({ ...form, graphic: value === "graphic", media_ids: value === "graphic" ? [] : form.media_ids })}
              options={[
                { value: "photo", label: "With photos" },
                { value: "graphic", label: "Graphic (no photo)" },
              ]}
            />
          </Field>
        ) : null}
        {!form.graphic || form.media_type === "video" ? (
          <Field label="Photos to use" hint={form.event_id ? "optional: the brain picks the event's best ones otherwise" : "optional: the brain picks fitting ones from the photo library otherwise"}>
            {form.event_id ? <MediaPicker eventId={form.event_id} value={form.media_ids} onChange={(media_ids) => setForm({ ...form, media_ids })} prefer={form.media_type === "video" ? "video" : "image"} max={maxPhotos} /> : null}
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button size="sm" icon={<Images />} disabled={!form.school_id} onClick={() => setChoosing(true)}>
                Upload or choose photos
              </Button>
              {!form.event_id && form.media_ids.length ? <span className="text-[12.5px] text-muted">{form.media_ids.length} chosen</span> : null}
            </div>
          </Field>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Working title" hint="optional" className="sm:col-span-1">
            <Input value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} placeholder="The brain names it" />
          </Field>
          <Field label="Publish date" hint="optional">
            <Input type="date" value={form.scheduled_on} onChange={(event) => setForm({ ...form, scheduled_on: event.target.value })} />
          </Field>
          <Field label="Time" hint="optional">
            <Input type="time" value={form.scheduled_time} onChange={(event) => setForm({ ...form, scheduled_time: event.target.value })} />
          </Field>
        </div>
      </div>
    </Modal>
    <PhotoChooser
      open={open && choosing}
      onClose={() => setChoosing(false)}
      schoolId={form.school_id}
      event={event ? { id: event.id, title: event.title } : null}
      value={form.media_ids}
      max={maxPhotos}
      videos={form.media_type === "video" || form.media_type === "story"}
      title="Photos for the new post"
      confirmLabel={(count) => `Use ${count === 1 ? "this photo" : `these ${count} photos`}`}
      onConfirm={(media_ids) => {
        setForm((current) => ({ ...current, media_ids }));
        setChoosing(false);
      }}
      onSuspend={setSuspended}
    />
    </>
  );
}
