"use client";

import { CalendarDays, CalendarSync, Cpu, DatabaseBackup, FolderSync, Palette, UserRound, Users } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import * as React from "react";
import { useApp } from "@/components/providers";
import { BrandSettings } from "@/components/settings/brand";
import { ModelsSettings } from "@/components/settings/models";
import { CalendarsSettings } from "@/components/settings/calendars";
import { SourcesSettings } from "@/components/settings/sources";
import { DataSettings } from "@/components/settings/data";
import { AccountSettings, PlanningSettings, TeamSettings } from "@/components/settings/workspace";
import { PageHeader } from "@/components/shell";
import { cn } from "@/lib/cn";

const TABS = [
  { id: "brand", label: "Schools and brand", hint: "Profiles, brandbooks, logos", icon: Palette },
  { id: "calendars", label: "Calendars", hint: "Where events come from and go to", icon: CalendarSync },
  { id: "sources", label: "Google Drive", hint: "Where events and uploads are saved", icon: FolderSync },
  { id: "models", label: "AI models", hint: "Keys and which model does what", icon: Cpu },
  { id: "planning", label: "Planning", hint: "Time zone, cadence, platforms", icon: CalendarDays },
  { id: "team", label: "Team", hint: "Who can sign in", icon: Users },
  { id: "account", label: "Account", hint: "Your name and password", icon: UserRound },
  { id: "data", label: "Data", hint: "Start again with a clean slate", icon: DatabaseBackup },
] as const;
type TabId = (typeof TABS)[number]["id"];

function SettingsPage() {
  const router = useRouter();
  const search = useSearchParams();
  const { boot, current } = useApp();
  const tab = (TABS.find((item) => item.id === search.get("tab"))?.id ?? "brand") as TabId;
  const schoolId = search.get("school") ?? current?.id ?? boot.schools[0]?.id ?? "";
  const go = (params: Record<string, string | null>) => {
    const next = new URLSearchParams(window.location.search);
    for (const [key, value] of Object.entries(params)) {
      if (value === null) next.delete(key);
      else next.set(key, value);
    }
    router.replace(`/settings${next.size ? `?${next}` : ""}`, { scroll: false });
  };

  return (
    <>
      <PageHeader title="Settings" subtitle="Set up what the brain knows and how it works: the schools' profiles and brand kits, the calendars events come from, the Google Drive copy, and which AI model handles each job." />
      <div className="flex min-h-0 flex-1 gap-8 px-8 pt-6">
        <nav className="w-[232px] shrink-0 space-y-1">
          {TABS.map((item) => (
            <button
              key={item.id}
              onClick={() => go({ tab: item.id })}
              aria-current={tab === item.id ? "page" : undefined}
              className={cn("flex w-full items-center gap-3 rounded-[18px] px-3 py-2.5 text-left transition-colors", tab === item.id ? "bg-ink/[0.05]" : "hover:bg-ink/[0.03]")}
            >
              <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-full", tab === item.id ? "bg-ink text-white" : "bg-ink/[0.05] text-ink-soft")}>
                <item.icon className="size-4" />
              </span>
              <span className="min-w-0">
                <span className="block text-[13.5px] font-medium">{item.label}</span>
                <span className="block truncate text-[12px] text-muted">{item.hint}</span>
              </span>
            </button>
          ))}
        </nav>
        <div className="min-w-0 flex-1 overflow-y-auto pb-10 pr-1">
          <div className="max-w-[1040px]">
            {tab === "brand" ? <BrandSettings schoolId={schoolId} onSchool={(id) => go({ school: id })} /> : null}
            {tab === "calendars" ? <CalendarsSettings /> : null}
            {tab === "sources" ? <SourcesSettings /> : null}
            {tab === "models" ? <ModelsSettings /> : null}
            {tab === "planning" ? <PlanningSettings /> : null}
            {tab === "team" ? <TeamSettings /> : null}
            {tab === "account" ? <AccountSettings /> : null}
            {tab === "data" ? <DataSettings /> : null}
          </div>
        </div>
      </div>
    </>
  );
}

export default function Page() {
  return (
    <React.Suspense>
      <SettingsPage />
    </React.Suspense>
  );
}
