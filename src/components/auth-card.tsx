"use client";

import * as React from "react";
import { LogoMark } from "./brand";

/** The centred card used by the sign-in and first-run screens. */
export function AuthCard({ title, subtitle, children, footer }: { title: string; subtitle: string; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <div className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-canvas px-4 py-10">
      <div className="aurora pointer-events-none absolute left-1/2 top-1/2 h-[560px] w-[760px] -translate-x-1/2 -translate-y-1/2 rounded-full opacity-70 blur-3xl" />
      <div className="relative w-full max-w-[420px]">
        <div className="mb-7 flex items-center justify-center gap-2.5">
          <LogoMark size={34} />
          <span className="text-[19px] font-medium tracking-[-0.02em]">Schola</span>
        </div>
        <div className="rounded-[28px] border border-line bg-surface p-8 shadow-pop">
          <h1 className="text-[24px] font-[430] leading-tight tracking-[-0.02em]">{title}</h1>
          <p className="mt-2 text-[14px] leading-relaxed text-muted">{subtitle}</p>
          <div className="mt-6">{children}</div>
        </div>
        {footer ? <p className="mt-5 text-center text-[12.5px] text-faint">{footer}</p> : null}
      </div>
    </div>
  );
}
