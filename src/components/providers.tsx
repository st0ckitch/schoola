"use client";

import * as React from "react";
import { Toaster } from "sonner";
import useSWR, { SWRConfig, useSWRConfig } from "swr";
import type { Bootstrap, School } from "@/lib/types";
import { fetcher } from "@/lib/client";
import { LogoMark } from "./brand";
import { TooltipProvider } from "./ui";

interface AppState {
  boot: Bootstrap;
  /** The school filter chosen in the sidebar: "all" or a school id. */
  school: string;
  setSchool: (id: string) => void;
  /** The selected school, or null when viewing all schools. */
  current: School | null;
  schoolById: (id: string | null | undefined) => School | null;
  /** "school=<id>" for API calls, or an empty string when viewing all schools. */
  schoolQuery: string;
  isAdmin: boolean;
  refresh: () => void;
}

const AppContext = React.createContext<AppState | null>(null);

export function useApp(): AppState {
  const value = React.useContext(AppContext);
  if (!value) throw new Error("useApp must be used inside AppProvider");
  return value;
}

const STORAGE_KEY = "schola.school";

function Splash() {
  return (
    <div className="flex h-dvh items-center justify-center bg-canvas">
      <div className="animate-pulse">
        <LogoMark size={40} />
      </div>
    </div>
  );
}

function AppState({ children }: { children: React.ReactNode }) {
  const { data: boot, mutate } = useSWR<Bootstrap>("bootstrap", fetcher, { revalidateOnFocus: false });
  const [school, setSchoolState] = React.useState("all");

  React.useEffect(() => {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored) setSchoolState(stored);
  }, []);

  const setSchool = React.useCallback((id: string) => {
    setSchoolState(id);
    window.localStorage.setItem(STORAGE_KEY, id);
  }, []);

  const value = React.useMemo<AppState | null>(() => {
    if (!boot) return null;
    const byId = new Map(boot.schools.map((item) => [item.id, item]));
    const selected = school !== "all" && byId.has(school) ? school : "all";
    return {
      boot,
      school: selected,
      setSchool,
      current: selected === "all" ? null : (byId.get(selected) ?? null),
      schoolById: (id) => (id ? (byId.get(id) ?? null) : null),
      schoolQuery: selected === "all" ? "" : `school=${selected}`,
      isAdmin: boot.user.role === "admin",
      refresh: () => void mutate(),
    };
  }, [boot, school, setSchool, mutate]);

  if (!value) return <Splash />;
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  return (
    <SWRConfig value={{ fetcher, revalidateOnFocus: false, dedupingInterval: 1500, keepPreviousData: true }}>
      <TooltipProvider>
        <AppState>{children}</AppState>
      </TooltipProvider>
    </SWRConfig>
  );
}

export function Toasts() {
  return (
    <Toaster
      position="bottom-right"
      gap={10}
      toastOptions={{
        classNames: {
          toast: "!rounded-2xl !border !border-line !bg-surface !text-ink !shadow-pop !font-sans !text-[13.5px] !px-4 !py-3.5",
          description: "!text-muted !text-[12.5px]",
          title: "!font-medium",
        },
      }}
    />
  );
}

/** Revalidates every cached list whose key starts with one of the given prefixes. */
export function useRefresh() {
  const { mutate } = useSWRConfig();
  return React.useCallback(
    (...prefixes: string[]) => mutate((key) => typeof key === "string" && prefixes.some((prefix) => key === prefix || key.startsWith(`${prefix}?`) || key.startsWith(`${prefix}/`))),
    [mutate],
  );
}
