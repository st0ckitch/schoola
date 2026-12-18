"use client";

import { Brain, CalendarDays, Clapperboard, History, LayoutGrid, Library, LogOut, PanelLeft, Settings, Sparkles } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import * as React from "react";
import { api } from "@/lib/client";
import { cn } from "@/lib/cn";
import { LogoMark, SchoolDot } from "./brand";
import { useApp } from "./providers";
import { Avatar, Button, Menu, MenuItem, Tooltip } from "./ui";

const NAV: { group?: string; items: { href: string; label: string; icon: React.ComponentType<{ className?: string }> }[] }[] = [
  {
    items: [
      { href: "/", label: "Overview", icon: LayoutGrid },
      { href: "/knowledge", label: "Knowledge Base", icon: Library },
      { href: "/brain", label: "Brain", icon: Brain },
    ],
  },
  {
    group: "Create",
    items: [
      { href: "/planner", label: "Post Ideas", icon: CalendarDays },
      { href: "/studio", label: "Post Generator", icon: Sparkles },
      { href: "/briefs", label: "Brief Generator", icon: Clapperboard },
    ],
  },
  {
    group: "Workspace",
    items: [
      { href: "/history", label: "History", icon: History },
      { href: "/settings", label: "Settings", icon: Settings },
    ],
  },
];

function SchoolSwitch({ collapsed }: { collapsed: boolean }) {
  const { boot, school, setSchool } = useApp();
  const options = [{ id: "all", label: "All", school: null as (typeof boot.schools)[number] | null }, ...boot.schools.map((item) => ({ id: item.id, label: item.short_name, school: item }))];
  if (collapsed) {
    const index = options.findIndex((option) => option.id === school);
    const next = options[(index + 1) % options.length];
    const active = options[index] ?? options[0];
    return (
      <Tooltip label={`Showing ${active.id === "all" ? "all schools" : active.label}. Click to switch.`} side="right">
        <button onClick={() => setSchool(next.id)} className="mx-auto flex size-10 items-center justify-center rounded-full border border-line bg-surface text-[11px] font-semibold">
          {active.school ? <SchoolDot school={active.school} size={10} /> : "All"}
        </button>
      </Tooltip>
    );
  }
  return (
    <div role="radiogroup" aria-label="School" className="flex rounded-full bg-ink/[0.05] p-[3px]">
      {options.map((option) => {
        const active = option.id === school;
        return (
          <button
            key={option.id}
            role="radio"
            aria-checked={active}
            onClick={() => setSchool(option.id)}
            className={cn(
              "flex h-8 flex-1 items-center justify-center gap-1.5 rounded-full text-[12.5px] font-medium transition-all",
              active ? "bg-surface text-ink shadow-[0_1px_2px_rgb(13_13_15/0.10)]" : "text-muted hover:text-ink",
            )}
          >
            {option.school ? <SchoolDot school={option.school} size={7} /> : null}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

function Engines({ collapsed }: { collapsed: boolean }) {
  const { boot } = useApp();
  const engines = [
    { label: "Claude", on: boot.providers.claude.set },
    { label: "Gemini", on: boot.providers.gemini.set },
    { label: "Drive", on: boot.providers.drive.set },
  ];
  const ready = engines.filter((engine) => engine.on).length;
  if (collapsed) {
    return (
      <Tooltip label={`${ready} of 3 engines connected`} side="right">
        <Link href="/settings?tab=models" className="mx-auto flex size-10 items-center justify-center gap-[3px] rounded-full border border-line bg-surface">
          {engines.map((engine) => (
            <span key={engine.label} className={cn("size-1.5 rounded-full", engine.on ? "bg-[#3fbf6f]" : "bg-line-strong")} />
          ))}
        </Link>
      </Tooltip>
    );
  }
  return (
    <Link href={ready === 3 ? "/settings?tab=models" : "/settings?tab=models"} className="group block rounded-[20px] border border-line bg-surface p-3.5 transition-colors hover:border-line-strong">
      <div className="flex items-center justify-between">
        <span className="text-[12.5px] font-medium text-ink">{ready === 3 ? "Engines connected" : "Connect the engines"}</span>
        <span className="text-[11px] tabular-nums text-faint">{ready}/3</span>
      </div>
      <div className="mt-2.5 flex gap-3">
        {engines.map((engine) => (
          <span key={engine.label} className="flex items-center gap-1.5 text-[11.5px] text-muted">
            <span className={cn("size-1.5 rounded-full", engine.on ? "bg-[#3fbf6f]" : "bg-line-strong")} />
            {engine.label}
          </span>
        ))}
      </div>
      {ready < 3 ? <p className="mt-2 text-[11.5px] leading-snug text-faint">Add your keys in Settings to switch on generation.</p> : null}
    </Link>
  );
}

export function Sidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const { boot } = useApp();
  const [collapsed, setCollapsed] = React.useState(false);

  React.useEffect(() => {
    setCollapsed(window.localStorage.getItem("schola.sidebar") === "collapsed" || window.innerWidth < 1100);
  }, []);
  const toggle = () => {
    setCollapsed((value) => {
      window.localStorage.setItem("schola.sidebar", value ? "open" : "collapsed");
      return !value;
    });
  };
  const signOut = async () => {
    await api("auth/logout", { method: "POST" });
    router.replace("/login");
  };

  return (
    <aside className={cn("no-print flex shrink-0 flex-col py-2 transition-[width] duration-200", collapsed ? "w-[60px]" : "w-[236px]")}>
      <div className={cn("flex h-11 items-center", collapsed ? "justify-center" : "justify-between pl-2 pr-1")}>
        {collapsed ? (
          <button onClick={toggle} aria-label="Expand sidebar">
            <LogoMark />
          </button>
        ) : (
          <>
            <Link href="/" className="flex items-center gap-2.5">
              <LogoMark />
              <span className="text-[17px] font-medium tracking-[-0.02em]">{boot.settings.workspaceName}</span>
            </Link>
            <Button variant="ghost" size="icon-sm" onClick={toggle} aria-label="Collapse sidebar" className="text-faint">
              <PanelLeft />
            </Button>
          </>
        )}
      </div>

      <div className={cn("mt-5", collapsed ? "" : "px-1")}>
        <SchoolSwitch collapsed={collapsed} />
      </div>

      <nav className="mt-5 flex-1 space-y-5 overflow-y-auto">
        {NAV.map((section, index) => (
          <div key={index}>
            {section.group && !collapsed ? <div className="mb-1.5 px-3 text-[11px] font-medium uppercase tracking-[0.08em] text-faint">{section.group}</div> : null}
            {section.group && collapsed ? <div className="mx-auto mb-2 h-px w-6 bg-line-strong" /> : null}
            <ul className="space-y-0.5">
              {section.items.map((item) => {
                const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
                const link = (
                  <Link
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "group relative flex h-10 items-center rounded-full text-[13.5px] transition-colors",
                      collapsed ? "mx-auto w-10 justify-center" : "gap-3 px-3",
                      active ? "bg-surface font-medium text-ink shadow-soft" : "text-ink-soft hover:bg-ink/[0.04] hover:text-ink",
                    )}
                  >
                    <item.icon className={cn("size-[17px] shrink-0", active ? "text-ink" : "text-muted group-hover:text-ink")} />
                    {collapsed ? null : item.label}
                    {active && !collapsed ? <span className="ml-auto size-1.5 rounded-full bg-lime-deep" /> : null}
                  </Link>
                );
                return (
                  <li key={item.href}>
                    {collapsed ? (
                      <Tooltip label={item.label} side="right">
                        {link}
                      </Tooltip>
                    ) : (
                      link
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className={cn("space-y-2.5 pt-3", collapsed ? "" : "px-1")}>
        <Engines collapsed={collapsed} />
        <Menu
          align="start"
          trigger={
            <button className={cn("flex w-full items-center rounded-full text-left transition-colors hover:bg-ink/[0.04]", collapsed ? "justify-center py-1" : "gap-2.5 p-1.5 pr-3")}>
              <Avatar name={boot.user.name} size={collapsed ? 34 : 32} />
              {collapsed ? null : (
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium leading-tight">{boot.user.name}</span>
                  <span className="block truncate text-[11.5px] leading-tight text-faint">{boot.user.role === "admin" ? "Admin" : "Member"}</span>
                </span>
              )}
            </button>
          }
        >
          <MenuItem icon={<Settings />} onSelect={() => router.push("/settings?tab=account")}>
            Account
          </MenuItem>
          <MenuItem icon={<LogOut />} onSelect={signOut}>
            Sign out
          </MenuItem>
        </Menu>
      </div>
    </aside>
  );
}

/** The title row at the top of every page. */
export function PageHeader({ title, subtitle, actions, children }: { title: React.ReactNode; subtitle?: React.ReactNode; actions?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <header className="no-print shrink-0 px-8 pt-6">
      <div className="flex min-h-11 flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h1 className="text-[28px] font-[420] leading-[1.15] tracking-[-0.025em] text-ink">{title}</h1>
          {subtitle ? <p className="mt-1.5 max-w-2xl text-[14px] leading-relaxed text-muted">{subtitle}</p> : null}
        </div>
        {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {children}
    </header>
  );
}

export function PageBody({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("min-h-0 flex-1 overflow-y-auto px-8 pb-10 pt-6", className)}>{children}</div>;
}
