"use client";

import { Clapperboard, GalleryHorizontalEnd, Image as ImageIcon, Smartphone } from "lucide-react";
import type { MediaType, Platform, School } from "@/lib/types";
import { MEDIA_TYPE_LABEL, PLATFORM_LABEL } from "@/lib/constants";
import { cn } from "@/lib/cn";
import { Pill, type Tone } from "./ui";

export function LogoMark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <rect width="32" height="32" rx="10" fill="#0d0d0f" />
      <path d="M7 21a9 9 0 0 1 18 0z" fill="#c7f25c" />
      <circle cx="16" cy="10.5" r="2.6" fill="#ffffff" />
    </svg>
  );
}

export function PlatformIcon({ platform, className }: { platform: Platform; className?: string }) {
  const common = { viewBox: "0 0 24 24", className: cn("size-4", className), "aria-hidden": true } as const;
  if (platform === "instagram") {
    return (
      <svg {...common} fill="none" stroke="currentColor" strokeWidth="1.9">
        <rect x="3.5" y="3.5" width="17" height="17" rx="5" />
        <circle cx="12" cy="12" r="3.9" />
        <circle cx="17.1" cy="6.9" r="0.6" fill="currentColor" />
      </svg>
    );
  }
  if (platform === "facebook") {
    return (
      <svg {...common} fill="currentColor">
        <path d="M13.6 21v-7.4h2.5l.4-3h-2.9V8.8c0-.9.3-1.4 1.5-1.4h1.5V4.7c-.3 0-1.2-.1-2.2-.1-2.2 0-3.7 1.3-3.7 3.8v2.2H8.2v3h2.5V21z" />
      </svg>
    );
  }
  return (
    <svg {...common} fill="currentColor">
      <path d="M6.94 8.98H3.56V20h3.38V8.98zM5.25 3.5a1.96 1.96 0 1 0 0 3.92 1.96 1.96 0 0 0 0-3.92zM20.44 13.3c0-3.3-1.76-4.84-4.1-4.84-1.9 0-2.74 1.04-3.21 1.77V8.98H9.75c.04 1 0 11.02 0 11.02h3.38v-6.15c0-.33.02-.66.12-.9.27-.66.87-1.34 1.89-1.34 1.33 0 1.86 1.02 1.86 2.5V20h3.38v-6.7z" />
    </svg>
  );
}

export function PlatformRow({ platforms, className }: { platforms: Platform[]; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-muted", className)}>
      {platforms.map((platform) => (
        <span key={platform} title={PLATFORM_LABEL[platform]}>
          <PlatformIcon platform={platform} className="size-[15px]" />
        </span>
      ))}
    </span>
  );
}

export const FORMAT_TONE: Record<MediaType, Tone> = { video: "violet", carousel: "lime", static: "sky", story: "amber" };

/**
 * One solid colour per format, used wherever formats have to be told apart at a glance
 * (calendar markers, charts). The set, in this order, passes the colour-blind separation,
 * lightness and chroma checks on a white surface; green and yellow sit below 3:1 contrast,
 * so every chart that uses them also prints labels and offers a table view.
 */
export const FORMAT_COLOR: Record<MediaType, string> = { video: "#8257f5", carousel: "#6fae12", static: "#257de0", story: "#f2a600" };
/** Ink for text printed inside a block of the format colour. */
export const FORMAT_INK: Record<MediaType, string> = { video: "#ffffff", carousel: "#0b0b0b", static: "#ffffff", story: "#0b0b0b" };
export const FORMAT_ORDER: MediaType[] = ["video", "carousel", "static", "story"];

export function FormatIcon({ format, className }: { format: MediaType; className?: string }) {
  const Icon = format === "video" ? Clapperboard : format === "carousel" ? GalleryHorizontalEnd : format === "story" ? Smartphone : ImageIcon;
  return <Icon className={className} />;
}

export function FormatPill({ format, className }: { format: MediaType; className?: string }) {
  return (
    <Pill tone={FORMAT_TONE[format]} icon={<FormatIcon format={format} />} className={className}>
      {MEDIA_TYPE_LABEL[format]}
    </Pill>
  );
}

export function SchoolDot({ school, size = 8 }: { school: Pick<School, "colors"> | null | undefined; size?: number }) {
  return <span className="inline-block shrink-0 rounded-full" style={{ width: size, height: size, background: school?.colors?.primary ?? "#a5a5ab" }} />;
}

export function SchoolTag({ school, className }: { school: Pick<School, "short_name" | "colors"> | null | undefined; className?: string }) {
  if (!school) return null;
  return (
    <span className={cn("inline-flex h-[22px] items-center gap-1.5 whitespace-nowrap rounded-full border border-line px-2 text-[11.5px] font-medium leading-none text-ink-soft", className)}>
      <SchoolDot school={school} size={7} />
      {school.short_name}
    </span>
  );
}

const STATUS: Record<string, { label: string; tone: Tone }> = {
  scheduled: { label: "Scheduled", tone: "sky" },
  generated: { label: "Generated", tone: "violet" },
  published: { label: "Published", tone: "green" },
  dismissed: { label: "Dismissed", tone: "neutral" },
  generating: { label: "Generating", tone: "violet" },
  draft: { label: "Draft", tone: "amber" },
  approved: { label: "Approved", tone: "lime" },
  final: { label: "Final", tone: "lime" },
  failed: { label: "Failed", tone: "rose" },
};

export function StatusPill({ status }: { status: string }) {
  const entry = STATUS[status] ?? { label: status, tone: "neutral" as Tone };
  return <Pill tone={entry.tone}>{entry.label}</Pill>;
}
