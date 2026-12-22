"use client";

import { Monitor, Smartphone } from "lucide-react";
import * as React from "react";
import type { Platform, Post, School, Visual } from "@/lib/types";
import { PLATFORM_LABEL } from "@/lib/constants";
import type { VisualFonts } from "@/lib/visual-doc";
import { cn } from "@/lib/cn";
import { PlatformIcon } from "./brand";
import { Modal, Segmented } from "./ui";
import { VisualFrame } from "./visual-frame";

interface Props {
  open: boolean;
  onClose: () => void;
  post: Post;
  school: Pick<School, "short_name" | "name" | "colors"> | null | undefined;
  visuals: Visual[];
  fonts: VisualFonts;
  caption: string;
  hashtags: string[];
}

const CUT = { instagram: 125, facebook: 480, linkedin: 210 } as const;

function Caption({ text, hashtags, cut, more }: { text: string; hashtags: string[]; cut: number; more: string }) {
  const [openText, setOpenText] = React.useState(false);
  const full = `${text}${hashtags.length ? `\n\n${hashtags.join(" ")}` : ""}`;
  const clipped = !openText && full.length > cut;
  return (
    <p className="whitespace-pre-wrap break-words text-[13px] leading-[1.4]">
      {clipped ? full.slice(0, cut).trimEnd() + "… " : full}
      {clipped ? (
        <button type="button" className="text-muted" onClick={() => setOpenText(true)}>
          {more}
        </button>
      ) : null}
    </p>
  );
}

function Dots({ count, active }: { count: number; active: number }) {
  if (count < 2) return null;
  return (
    <div className="flex justify-center gap-1 py-2">
      {Array.from({ length: count }, (_, i) => (
        <span key={i} className={cn("size-1.5 rounded-full", i === active ? "bg-[#0095f6]" : "bg-black/20")} />
      ))}
    </div>
  );
}

/** The post as the three networks show it, on a phone and on a desktop screen. */
export function PostPreview({ open, onClose, post, school, visuals, fonts, caption, hashtags }: Props) {
  const [platform, setPlatform] = React.useState<Platform>(post.platforms[0] ?? "instagram");
  const [device, setDevice] = React.useState<"phone" | "desktop">("phone");
  const [slide, setSlide] = React.useState(0);
  React.useEffect(() => {
    if (open) {
      setSlide(0);
      setPlatform(post.platforms[0] ?? "instagram");
    }
  }, [open, post.platforms]);
  const visual = visuals[Math.min(slide, Math.max(0, visuals.length - 1))];
  const name = school?.name ?? "School";
  const initials = (school?.short_name ?? "S").slice(0, 2).toUpperCase();
  const colour = school?.colors?.primary ?? "#12284c";
  const hasVisual = !!visual;

  const Avatar = ({ size = 32 }: { size?: number }) => (
    <span className="flex shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white" style={{ width: size, height: size, background: colour }}>
      {initials}
    </span>
  );
  const Media = ({ className }: { className?: string }) =>
    hasVisual ? (
      <div className={cn("relative", className)}>
        <VisualFrame visual={visual!} fonts={fonts} rounded="rounded-none" />
        {visuals.length > 1 ? (
          <>
            <button type="button" aria-label="Previous slide" onClick={() => setSlide((s) => Math.max(0, s - 1))} className="absolute left-2 top-1/2 size-7 -translate-y-1/2 rounded-full bg-white/90 text-[14px] shadow disabled:opacity-0" disabled={slide === 0}>
              ‹
            </button>
            <button type="button" aria-label="Next slide" onClick={() => setSlide((s) => Math.min(visuals.length - 1, s + 1))} className="absolute right-2 top-1/2 size-7 -translate-y-1/2 rounded-full bg-white/90 text-[14px] shadow disabled:opacity-0" disabled={slide === visuals.length - 1}>
              ›
            </button>
            <span className="absolute right-2 top-2 rounded-full bg-black/60 px-2 py-0.5 text-[11px] text-white">
              {slide + 1}/{visuals.length}
            </span>
          </>
        ) : null}
      </div>
    ) : (
      <div className={cn("flex items-center justify-center bg-neutral-100 text-[12px] text-neutral-400", className)} style={{ aspectRatio: "4 / 5" }}>
        No visual yet
      </div>
    );

  const card = (
    <div className="bg-white text-[#262626]" style={{ fontFamily: "-apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" }}>
      {platform === "instagram" ? (
        <>
          <div className="flex items-center gap-2.5 px-3 py-2.5">
            <Avatar />
            <div className="min-w-0 flex-1 leading-tight">
              <div className="truncate text-[13px] font-semibold">{school?.short_name?.toLowerCase() ?? "school"}</div>
              <div className="text-[11px] text-neutral-500">{post.event_title ?? "Tbilisi, Georgia"}</div>
            </div>
            <span className="text-[16px] tracking-widest text-neutral-700">···</span>
          </div>
          <Media />
          <div className="flex items-center gap-4 px-3 pt-2.5 text-[20px]">
            <span>♡</span>
            <span>◯</span>
            <span>➢</span>
            <span className="ml-auto">⌑</span>
          </div>
          <Dots count={visuals.length} active={slide} />
          <div className="px-3 pb-3.5">
            <div className="text-[13px] font-semibold">128 likes</div>
            <div className="mt-1 text-[13px]">
              <span className="mr-1.5 font-semibold">{school?.short_name?.toLowerCase() ?? "school"}</span>
              <span className="inline">
                <Caption text={caption} hashtags={hashtags} cut={CUT.instagram} more="more" />
              </span>
            </div>
            <div className="mt-1.5 text-[11px] uppercase tracking-wide text-neutral-400">{post.scheduled_on ? new Date(post.scheduled_on).toLocaleDateString("en-GB", { day: "numeric", month: "long" }) : "Just now"}</div>
          </div>
        </>
      ) : platform === "facebook" ? (
        <>
          <div className="flex items-center gap-2.5 px-3 py-3">
            <Avatar size={40} />
            <div className="min-w-0 flex-1 leading-tight">
              <div className="truncate text-[14px] font-semibold">{name}</div>
              <div className="text-[12px] text-neutral-500">{post.scheduled_on ? new Date(post.scheduled_on).toLocaleDateString("en-GB", { day: "numeric", month: "long" }) : "Just now"} · 🌐</div>
            </div>
            <span className="text-[16px] tracking-widest text-neutral-700">···</span>
          </div>
          <div className="px-3 pb-2.5">
            <Caption text={caption} hashtags={hashtags} cut={CUT.facebook} more="See more" />
          </div>
          <Media />
          <div className="flex items-center justify-between px-3 py-2 text-[12px] text-neutral-500">
            <span>👍❤️ 96</span>
            <span>12 comments · 4 shares</span>
          </div>
          <div className="mx-3 flex justify-around border-t border-neutral-200 py-1.5 text-[13px] font-medium text-neutral-600">
            <span>Like</span>
            <span>Comment</span>
            <span>Share</span>
          </div>
        </>
      ) : (
        <>
          <div className="flex items-center gap-2.5 px-3 py-3">
            <Avatar size={44} />
            <div className="min-w-0 flex-1 leading-tight">
              <div className="truncate text-[14px] font-semibold">{name}</div>
              <div className="truncate text-[12px] text-neutral-500">2,480 followers</div>
              <div className="text-[12px] text-neutral-500">{post.scheduled_on ? new Date(post.scheduled_on).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "Just now"} · 🌐</div>
            </div>
            <span className="text-[13px] font-semibold text-[#0a66c2]">+ Follow</span>
          </div>
          <div className="px-3 pb-2.5 text-[#000000e6]">
            <Caption text={caption} hashtags={hashtags} cut={CUT.linkedin} more="…more" />
          </div>
          <Media />
          <div className="flex items-center justify-between px-3 py-2 text-[12px] text-neutral-500">
            <span>👍💡 74</span>
            <span>9 comments · 3 reposts</span>
          </div>
          <div className="mx-3 flex justify-around border-t border-neutral-200 py-1.5 text-[12.5px] font-semibold text-neutral-600">
            <span>Like</span>
            <span>Comment</span>
            <span>Repost</span>
            <span>Send</span>
          </div>
        </>
      )}
    </div>
  );

  return (
    <Modal open={open} onOpenChange={(value) => !value && onClose()} title="Preview" description="How the post looks in the feed. The caption is cut the way each network cuts it; tap “more” to open it." size="lg">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="flex gap-1.5">
          {post.platforms.map((item) => (
            <button key={item} type="button" onClick={() => setPlatform(item)} aria-pressed={item === platform} className={cn("inline-flex h-9 items-center gap-2 rounded-full px-3.5 text-[13px] font-medium transition-colors", item === platform ? "bg-ink text-white" : "bg-ink/[0.04] text-muted hover:text-ink")}>
              <PlatformIcon platform={item} className="size-[15px]" />
              {PLATFORM_LABEL[item]}
            </button>
          ))}
        </div>
        <div className="ml-auto">
          <Segmented
            value={device}
            onChange={setDevice}
            size="sm"
            options={[
              { value: "phone", label: "Phone", icon: <Smartphone className="size-3.5" /> },
              { value: "desktop", label: "Desktop", icon: <Monitor className="size-3.5" /> },
            ]}
          />
        </div>
      </div>
      <div className="flex justify-center rounded-[24px] bg-wash p-6">
        {device === "phone" ? (
          <div className="w-[375px] max-w-full overflow-hidden rounded-[44px] border-[10px] border-[#111] bg-black shadow-pop">
            <div className="flex h-[26px] items-end justify-center bg-white">
              <span className="mb-1.5 h-[18px] w-[90px] rounded-full bg-black" />
            </div>
            <div className="max-h-[640px] overflow-y-auto bg-white">
              <div className="flex items-center justify-between px-4 py-2 text-[13px] font-semibold">
                <span>{PLATFORM_LABEL[platform]}</span>
                <span className="text-[11px] font-normal text-neutral-400">9:41</span>
              </div>
              {card}
            </div>
          </div>
        ) : (
          <div className="w-full max-w-[720px] overflow-hidden rounded-[14px] border border-line bg-[#f0f2f5] shadow-pop">
            <div className="flex items-center gap-1.5 border-b border-line bg-white px-3 py-2">
              <span className="size-2.5 rounded-full bg-[#ff5f57]" />
              <span className="size-2.5 rounded-full bg-[#febc2e]" />
              <span className="size-2.5 rounded-full bg-[#28c840]" />
              <span className="ml-3 flex-1 rounded-md bg-wash px-2 py-0.5 text-[11px] text-muted">{platform}.com</span>
            </div>
            <div className="flex justify-center p-6">
              <div className="w-[500px] max-w-full overflow-hidden rounded-xl border border-line shadow-soft">{card}</div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
