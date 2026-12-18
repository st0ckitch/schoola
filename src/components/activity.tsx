"use client";

import { BookOpenText, Brain, CalendarDays, Clapperboard, FolderSync, Images, Library, Palette, Settings, Sparkles, Star } from "lucide-react";
import Link from "next/link";
import type { ActivityItem } from "@/lib/types";
import { cn } from "@/lib/cn";
import { clockTime, timeAgo } from "@/lib/format";
import { SchoolTag } from "./brand";
import { useApp } from "./providers";
import { Avatar } from "./ui";

const AREAS: Record<string, { label: string; icon: React.ComponentType<{ className?: string }>; tint: string }> = {
  post: { label: "Posts", icon: Sparkles, tint: "bg-violet-wash text-violet-ink" },
  ideas: { label: "Post ideas", icon: CalendarDays, tint: "bg-sky-wash text-sky-ink" },
  brief: { label: "Briefs", icon: Clapperboard, tint: "bg-amber-wash text-amber-ink" },
  event: { label: "Events", icon: Star, tint: "bg-lime-wash text-lime-ink" },
  media: { label: "Media", icon: Images, tint: "bg-sky-wash text-sky-ink" },
  drive: { label: "Drive", icon: FolderSync, tint: "bg-green-wash text-green-ink" },
  brand: { label: "Brand", icon: Palette, tint: "bg-rose-wash text-rose-ink" },
  brain: { label: "Brain", icon: Brain, tint: "bg-violet-wash text-violet-ink" },
  playbook: { label: "Playbooks", icon: BookOpenText, tint: "bg-amber-wash text-amber-ink" },
  knowledge: { label: "Knowledge", icon: Library, tint: "bg-lime-wash text-lime-ink" },
  settings: { label: "Settings", icon: Settings, tint: "bg-ink/[0.05] text-ink-soft" },
};

export const areaOf = (type: string) => AREAS[type.split(".")[0]] ?? AREAS.settings;

/** Where in the workspace an activity entry leads when clicked. */
export function activityHref(item: ActivityItem): string | null {
  const area = item.type.split(".")[0];
  const deleted = item.type.endsWith(".deleted") || item.type.endsWith(".removed");
  if (deleted) return null;
  switch (item.entity) {
    case "post":
      return `/studio?post=${item.entity_id}`;
    case "brief":
      return `/briefs?brief=${item.entity_id}`;
    case "event":
      return `/knowledge?event=${item.entity_id}`;
    case "idea":
      return `/planner?idea=${item.entity_id}`;
    case "batch":
      return "/planner";
    case "instruction":
      return "/brain";
    case "playbook":
      return "/studio?tab=playbooks";
    case "chat":
      return `/brain?tab=ask&thread=${item.entity_id}`;
    case "reference_post":
      return "/knowledge?tab=posts";
    case "asset":
      return "/settings?tab=brand";
    case "school":
      return area === "drive" ? "/knowledge" : "/settings?tab=brand";
    default:
      return area === "settings" ? "/settings" : area === "knowledge" ? "/knowledge?tab=posts" : null;
  }
}

export function ActivityRow({ item, dense }: { item: ActivityItem; dense?: boolean }) {
  const { schoolById, school } = useApp();
  const area = areaOf(item.type);
  const href = activityHref(item);
  const body = (
    <>
      <span className={cn("flex shrink-0 items-center justify-center rounded-full", area.tint, dense ? "size-8" : "size-9")}>
        <area.icon className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-medium text-ink">{item.title}</span>
        {item.detail ? <span className={cn("block text-[12.5px] leading-snug text-muted", dense ? "truncate" : "line-clamp-2")}>{item.detail}</span> : null}
      </span>
      {!dense && school === "all" && item.school_id ? <SchoolTag school={schoolById(item.school_id)} /> : null}
      {!dense && item.user_name ? (
        <span className="hidden shrink-0 items-center gap-2 text-[12.5px] text-muted lg:flex">
          <Avatar name={item.user_name} size={22} />
          {item.user_name}
        </span>
      ) : null}
      <span className="w-[68px] shrink-0 text-right text-[12px] tabular-nums text-faint">{dense ? timeAgo(item.at) : clockTime(item.at)}</span>
    </>
  );
  const className = cn("flex items-center gap-3 rounded-2xl px-2.5 transition-colors", dense ? "py-2" : "py-2.5", href && "hover:bg-ink/[0.03]");
  return href ? (
    <Link href={href} className={className}>
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}
