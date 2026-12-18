"use client";

import { AppProvider, Toasts } from "@/components/providers";
import { Sidebar } from "@/components/shell";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppProvider>
      <div className="flex h-dvh gap-2.5 bg-canvas p-2.5 pl-3 print:block print:h-auto print:p-0">
        <Sidebar />
        <main className="print-sheet flex min-w-0 flex-1 flex-col overflow-hidden rounded-[28px] border border-line bg-surface shadow-[0_1px_2px_rgb(13_13_15/0.03)]">{children}</main>
      </div>
      <Toasts />
    </AppProvider>
  );
}
