"use client";

import { BookOpenText, FileText, Sparkles, Trash2, Type, Upload } from "lucide-react";
import * as React from "react";
import { toast } from "sonner";
import useSWR from "swr";
import type { Asset, AssetKind, BrandColors, Job, School } from "@/lib/types";
import { FONT_CATALOG } from "@/lib/fonts.generated";
import { api, attempt, followJob } from "@/lib/client";
import { fileSize } from "@/lib/format";
import { LanguageChoice, defaultLanguage } from "../idea-sheet";
import { useApp, useRefresh } from "../providers";
import { Button, Card, Field, Input, Notice, SectionTitle, Segmented, Select, Textarea, Tooltip } from "../ui";

const COLOR_ROLES: { key: keyof BrandColors; label: string; hint: string }[] = [
  { key: "primary", label: "Primary", hint: "Main brand colour" },
  { key: "secondary", label: "Secondary", hint: "Supporting colour" },
  { key: "accent", label: "Accent", hint: "Buttons, highlights" },
  { key: "background", label: "Background", hint: "Light surfaces" },
  { key: "text", label: "Text", hint: "Body copy" },
];

function UploadButton({ schoolId, kind, accept, label, onDone, multiple }: { schoolId: string; kind: AssetKind; accept: string; label: string; onDone: () => void; multiple?: boolean }) {
  const input = React.useRef<HTMLInputElement>(null);
  const [busy, setBusy] = React.useState(false);
  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    let count = 0;
    for (const file of files) {
      const form = new FormData();
      form.append("file", file);
      form.append("kind", kind);
      form.append("school_id", schoolId);
      if (await attempt(() => api("assets", { form }))) count++;
    }
    setBusy(false);
    if (input.current) input.current.value = "";
    if (count) {
      toast.success(count === 1 ? "Uploaded" : `Uploaded ${count} files`);
      onDone();
    }
  };
  return (
    <>
      <input ref={input} type="file" hidden accept={accept} multiple={multiple} onChange={(event) => upload(event.target.files)} />
      <Button size="sm" icon={<Upload />} loading={busy} onClick={() => input.current?.click()}>
        {label}
      </Button>
    </>
  );
}

function AssetLabel({ asset, onChanged }: { asset: Asset; onChanged: () => void }) {
  const [value, setValue] = React.useState(asset.label ?? "");
  React.useEffect(() => setValue(asset.label ?? ""), [asset.label]);
  return (
    <textarea
      rows={2}
      value={value}
      onChange={(event) => setValue(event.target.value.replace(/\n/g, " "))}
      onBlur={async () => {
        if (value.trim() === (asset.label ?? "")) return;
        await attempt(() => api(`assets/${asset.id}`, { method: "PATCH", body: { label: value } }));
        onChanged();
      }}
      aria-label="Label"
      className="block w-full resize-none rounded-md bg-transparent px-1 text-center text-[12px] leading-snug text-ink-soft outline-none hover:bg-ink/[0.04] focus:bg-ink/[0.05]"
    />
  );
}

export function BrandSettings({ schoolId, onSchool }: { schoolId: string; onSchool: (id: string) => void }) {
  const { boot, refresh, schoolById } = useApp();
  const refreshLists = useRefresh();
  const school = schoolById(schoolId) ?? boot.schools[0];
  const { data: assets, mutate: reloadAssets } = useSWR<Asset[]>(`assets?school=${school.id}`);
  const [draft, setDraft] = React.useState<Partial<School>>({});
  const [saving, setSaving] = React.useState(false);
  const [reading, setReading] = React.useState<string | null>(null);

  React.useEffect(() => setDraft({}), [school.id]);

  const merged = { ...school, ...draft } as School;
  const dirty = Object.keys(draft).length > 0;
  const set = <K extends keyof School>(key: K, value: School[K]) => setDraft((current) => ({ ...current, [key]: value }));
  const logos = assets?.filter((asset) => asset.kind === "logo") ?? [];
  const books = assets?.filter((asset) => asset.kind === "brandbook") ?? [];
  const fonts = assets?.filter((asset) => asset.kind === "font") ?? [];
  const patterns = assets?.filter((asset) => asset.kind === "pattern") ?? [];
  const fontChoices = [...new Set([...FONT_CATALOG.map((font) => font.family), ...fonts.map((font) => font.label || font.name), merged.fonts.heading, merged.fonts.body])];

  const save = async () => {
    setSaving(true);
    const saved = await attempt(() => api(`schools/${school.id}`, { method: "PATCH", body: draft }));
    setSaving(false);
    if (saved) {
      setDraft({});
      toast.success(`${school.short_name} saved`);
      refresh();
    }
  };

  const changedAssets = () => {
    void reloadAssets();
    void refreshLists("assets");
    refresh();
  };
  const removeAsset = async (asset: Asset) => {
    await attempt(() => api(`assets/${asset.id}`, { method: "DELETE" }));
    changedAssets();
  };
  const readBrandbook = async (asset: Asset) => {
    setReading(asset.id);
    const job = await attempt(() => api<Job>(`assets/${asset.id}/extract-brand`, { method: "POST" }));
    if (job) {
      const finished = await followJob(job, {
        title: "Claude is reading the brandbook",
        done: (result) => {
          const unmatched = (result.result as { unmatched_fonts?: string[] })?.unmatched_fonts ?? [];
          return unmatched.length ? `Brand kit updated. ${unmatched.join(" and ")} is not in the font list: upload the font file to use it.` : "Brand kit updated from the brandbook";
        },
      });
      if (finished) {
        setDraft({});
        refresh();
      }
    }
    setReading(null);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented value={school.id} onChange={onSchool} options={boot.schools.map((item) => ({ value: item.id, label: item.short_name }))} />
        {dirty ? (
          <div className="flex items-center gap-2">
            <span className="text-[12.5px] text-muted">Unsaved changes</span>
            <Button variant="ghost" onClick={() => setDraft({})}>
              Discard
            </Button>
            <Button variant="primary" loading={saving} onClick={save}>
              Save changes
            </Button>
          </div>
        ) : null}
      </div>

      <Card className="p-6">
        <SectionTitle title="School profile" hint="What the brain may state about the school. Keep it factual: it never invents what is not written here." />
        <div className="mt-5 grid gap-4 md:grid-cols-2">
          <Field label="Full name">
            <Input value={merged.name} onChange={(event) => set("name", event.target.value)} />
          </Field>
          <Field label="Name in Georgian" hint="Used in Georgian posts">
            <Input value={merged.name_local ?? ""} onChange={(event) => set("name_local", event.target.value)} placeholder="სკოლის სახელი ქართულად" />
          </Field>
          <div className="grid grid-cols-[110px_minmax(0,1fr)] gap-4">
            <Field label="Short name">
              <Input value={merged.short_name} onChange={(event) => set("short_name", event.target.value)} />
            </Field>
            <Field label="Website">
              <Input value={merged.website ?? ""} onChange={(event) => set("website", event.target.value)} placeholder="https://" />
            </Field>
          </div>
          <Field label="Tagline">
            <Input value={merged.tagline ?? ""} onChange={(event) => set("tagline", event.target.value)} placeholder="The line that goes under the logo" />
          </Field>
          <Field label="About the school" hint="In a few sentences">
            <Textarea rows={5} value={merged.about ?? ""} onChange={(event) => set("about", event.target.value)} placeholder="Curriculum, ages, what sets it apart" />
          </Field>
          <Field label="Audience" hint="Who the posts speak to">
            <Textarea rows={5} value={merged.audience ?? ""} onChange={(event) => set("audience", event.target.value)} placeholder="Current parents, prospective families, alumni…" />
          </Field>
          <Field label="School facts" hint="The brain's reference sheet: programmes, year groups, campus, accreditations, contacts. One fact per line." className="md:col-span-2">
            <Textarea autoGrow rows={8} value={merged.facts ?? ""} onChange={(event) => set("facts", event.target.value)} className="min-h-[190px]" placeholder={"**Programmes**\n- …\n\n**Campus**\n- …"} />
          </Field>
          <Field label="Default language" hint="New posts start in this language; you can switch for any post">
            <LanguageChoice
              both={false}
              value={defaultLanguage(merged)}
              onChange={(language) => set("languages", [language, language === "Georgian" ? "English" : "Georgian"])}
            />
          </Field>
          <Field label="The school's own hashtags" hint="Separated by spaces">
            <Input value={(merged.hashtags ?? []).join(" ")} onChange={(event) => set("hashtags", event.target.value.split(/\s+/))} onBlur={() => set("hashtags", (merged.hashtags ?? []).filter(Boolean))} placeholder="#BGA #BritishGeorgianAcademy" />
          </Field>
          <div className="grid grid-cols-3 gap-3 md:col-span-2">
            {(["instagram", "facebook", "linkedin"] as const).map((platform) => (
              <Field key={platform} label={platform[0].toUpperCase() + platform.slice(1)}>
                <Input value={merged.socials?.[platform] ?? ""} onChange={(event) => set("socials", { ...merged.socials, [platform]: event.target.value })} placeholder="@handle or link" />
              </Field>
            ))}
          </div>
        </div>
      </Card>

      <Card className="p-6">
        <SectionTitle title="Brandbook" hint="The brand guidelines as a PDF. Claude can read a new one and rewrite the summary, colours and typefaces below." action={<UploadButton schoolId={school.id} kind="brandbook" accept="application/pdf,.pdf" label="Upload PDF" onDone={changedAssets} />} />
        <div className="mt-4 space-y-2">
          {books.length ? (
            books.map((book) => (
              <div key={book.id} className="flex items-center gap-3 rounded-2xl border border-line px-4 py-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-rose-wash text-rose-ink">
                  <FileText className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <a href={book.url} target="_blank" rel="noreferrer" className="block truncate text-[13.5px] font-medium hover:underline">
                    {book.name}
                  </a>
                  <span className="text-[12px] text-muted">
                    {fileSize(book.size)}
                    {book.meta?.extracted_at ? " · read by Claude" : " · not read yet"}
                  </span>
                </span>
                <Tooltip label={boot.providers.claude.set ? null : "Connect Claude in AI models first"}>
                  <span>
                    <Button size="sm" variant={book.meta?.extracted_at ? "outline" : "accent"} icon={<Sparkles />} loading={reading === book.id} disabled={!boot.providers.claude.set} onClick={() => readBrandbook(book)}>
                      {book.meta?.extracted_at ? "Read again" : "Read with Claude"}
                    </Button>
                  </span>
                </Tooltip>
                <Button size="icon-sm" variant="ghost" aria-label="Remove brandbook" onClick={() => removeAsset(book)} className="text-faint hover:text-rose-ink">
                  <Trash2 />
                </Button>
              </div>
            ))
          ) : (
            <p className="flex items-center gap-3 rounded-2xl border border-dashed border-line-strong px-4 py-5 text-[13px] text-muted">
              <BookOpenText className="size-4 shrink-0 text-faint" />
              No brandbook yet. Without one the brain designs from the colours and typefaces set below.
            </p>
          )}
        </div>
        <Field label="Brand guidelines the brain follows" hint="Taken from the brandbook. Edit freely." className="mt-5">
          <Textarea autoGrow rows={6} value={merged.brand_summary ?? ""} onChange={(event) => set("brand_summary", event.target.value)} placeholder="Logo usage, colour roles, typography, photography style, do's and don'ts." className="min-h-[150px]" />
        </Field>
      </Card>

      <Card className="p-6">
        <SectionTitle title="Colours and typefaces" hint="Used in every generated visual." />
        <div className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-5">
          {COLOR_ROLES.map((role) => {
            const value = merged.colors?.[role.key] ?? "#000000";
            const valid = /^#[0-9a-f]{6}$/i.test(value);
            return (
              <div key={role.key} className="rounded-[18px] border border-line p-3">
                <label className="relative block h-16 cursor-pointer overflow-hidden rounded-[12px] border border-line" style={{ background: valid ? value : "#ffffff" }}>
                  <input type="color" value={valid ? value : "#000000"} onChange={(event) => set("colors", { ...merged.colors, [role.key]: event.target.value.toUpperCase() })} className="absolute inset-0 size-full cursor-pointer opacity-0" aria-label={`${role.label} colour`} />
                </label>
                <div className="mt-2.5 text-[13px] font-medium">{role.label}</div>
                <div className="text-[11.5px] text-faint">{role.hint}</div>
                <input value={value} onChange={(event) => set("colors", { ...merged.colors, [role.key]: event.target.value })} aria-label={`${role.label} hex code`} className="mt-1.5 w-full rounded-lg border border-line px-2 py-1 font-mono text-[12px] uppercase outline-none focus:border-ink" />
              </div>
            );
          })}
        </div>
        <div className="mt-5 grid gap-4 md:grid-cols-2">
          {(["heading", "body"] as const).map((role) => {
            const family = merged.fonts[role];
            const catalog = FONT_CATALOG.find((font) => font.family === family);
            return (
              <div key={role}>
                <Field label={role === "heading" ? "Heading typeface" : "Body typeface"}>
                  <Select value={family} onChange={(event) => set("fonts", { ...merged.fonts, [role]: event.target.value })}>
                    {fontChoices.map((choice) => (
                      <option key={choice} value={choice}>
                        {choice}
                        {FONT_CATALOG.find((font) => font.family === choice)?.georgian ? " (Georgian)" : ""}
                      </option>
                    ))}
                  </Select>
                </Field>
                {catalog ? <link rel="stylesheet" href={catalog.css} /> : null}
                <div className="mt-2 rounded-2xl bg-wash px-4 py-3" style={{ fontFamily: `'${family}', sans-serif` }}>
                  <span className={role === "heading" ? "text-[24px] font-bold leading-tight" : "text-[14.5px]"}>{role === "heading" ? "A term to remember" : "Every pupil had a part, and it showed. Join us on Friday 12 December at 18:30."}</span>
                </div>
              </div>
            );
          })}
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-2">
          {fonts.map((font) => (
            <span key={font.id} className="inline-flex h-9 items-center gap-2 rounded-full border border-line pl-3 pr-1 text-[12.5px]">
              <Type className="size-3.5 text-muted" />
              {font.label || font.name}
              <button onClick={() => removeAsset(font)} aria-label={`Remove ${font.label}`} className="flex size-7 items-center justify-center rounded-full text-faint hover:bg-rose-wash hover:text-rose-ink">
                <Trash2 className="size-3.5" />
              </button>
            </span>
          ))}
          <UploadButton schoolId={school.id} kind="font" accept=".woff2,.woff,.ttf,.otf" label="Upload a brand font" onDone={changedAssets} multiple />
          <span className="text-[12px] text-faint">Name the file after the typeface, for example “Gotham Bold.woff2”.</span>
        </div>
      </Card>

      <Card className="p-6">
        <SectionTitle title="Logos" hint="Each version you use, named for the background it belongs on: the brain reads the name to pick the right one. PNG or SVG with a transparent background." action={<UploadButton schoolId={school.id} kind="logo" accept=".png,.svg,.jpg,.jpeg,.webp" label="Upload logos" onDone={changedAssets} multiple />} />
        {logos.length ? (
          <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-3">
            {logos.map((logo) => (
              <div key={logo.id} className="group relative rounded-[18px] border border-line p-2">
                <div className="flex h-28 items-center justify-center rounded-[12px] bg-[repeating-conic-gradient(#b9b9b6_0_25%,#c9c9c6_0_50%)] bg-[length:14px_14px] px-6 py-4" title={logo.label ?? logo.name}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={logo.url} alt={logo.label ?? logo.name} className="max-h-full max-w-full object-contain" />
                </div>
                <div className="mt-1.5">
                  <AssetLabel asset={logo} onChanged={changedAssets} />
                </div>
                <button onClick={() => removeAsset(logo)} aria-label="Remove logo" className="absolute right-3 top-3 flex size-7 items-center justify-center rounded-full bg-surface text-faint opacity-0 shadow-sm transition-opacity hover:text-rose-ink focus:opacity-100 group-hover:opacity-100">
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            ))}
          </div>
        ) : (
          <Notice className="mt-4">No logo uploaded. Until there is one, generated visuals carry the school&apos;s short name in type instead.</Notice>
        )}
      </Card>

      <Card className="p-6">
        <SectionTitle title="Brand graphics" hint="Patterns and other decorative artwork from the brandbook. The brain may use them as bands, corners or panel backgrounds in a design." action={<UploadButton schoolId={school.id} kind="pattern" accept=".png,.svg,.jpg,.jpeg,.webp" label="Upload graphics" onDone={changedAssets} multiple />} />
        {patterns.length ? (
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {patterns.map((pattern) => (
              <div key={pattern.id} className="group relative rounded-[18px] border border-line p-2">
                <div className="flex h-28 items-center justify-center overflow-hidden rounded-[12px] bg-wash" title={pattern.label ?? pattern.name}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={pattern.url} alt={pattern.label ?? pattern.name} className="h-full w-full object-cover" />
                </div>
                <div className="mt-1.5">
                  <AssetLabel asset={pattern} onChanged={changedAssets} />
                </div>
                <button onClick={() => removeAsset(pattern)} aria-label="Remove graphic" className="absolute right-3 top-3 flex size-7 items-center justify-center rounded-full bg-surface text-faint opacity-0 shadow-sm transition-opacity hover:text-rose-ink focus:opacity-100 group-hover:opacity-100">
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            ))}
          </div>
        ) : (
          <p className="mt-4 text-[13px] text-muted">None yet.</p>
        )}
      </Card>
    </div>
  );
}
