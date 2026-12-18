"use client";

import { Table2 } from "lucide-react";
import * as React from "react";
import type { MediaType } from "@/lib/types";
import { MEDIA_TYPE_LABEL } from "@/lib/constants";
import { cn } from "@/lib/cn";
import { dayMonth, weekdayShort } from "@/lib/format";
import { FORMAT_COLOR, FORMAT_INK, FORMAT_ORDER } from "./brand";

export interface RhythmDay {
  date: string;
  total: number;
  video: number;
  carousel: number;
  static: number;
  story: number;
}

const REST = "#cfcfc9"; // de-emphasis grey: everything that is not video
const VIDEO = FORMAT_COLOR.video;

function LegendKey({ color, children }: { color: string; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[12px] text-muted">
      <span className="size-2.5 rounded-[3px]" style={{ background: color }} />
      {children}
    </span>
  );
}

function TableToggle({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={on}
      className={cn("inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[12px] font-medium transition-colors", on ? "bg-ink text-white" : "text-muted hover:bg-ink/[0.05] hover:text-ink")}
    >
      <Table2 className="size-3.5" />
      {on ? "Chart" : "Table"}
    </button>
  );
}

/**
 * Posts per day for the coming two weeks. Video is the series the team cares about, so it takes
 * the accent colour and every other format recedes into grey.
 */
export function RhythmChart({ days, today }: { days: RhythmDay[]; today: string }) {
  const [table, setTable] = React.useState(false);
  const [active, setActive] = React.useState<number | null>(null);
  const max = Math.max(3, ...days.map((day) => day.total));
  const ticks = Array.from({ length: max + 1 }, (_, i) => i).filter((tick) => max <= 5 || tick % 2 === 0);
  const height = 176;

  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-4">
          <LegendKey color={VIDEO}>Reels (video)</LegendKey>
          <LegendKey color={REST}>Other formats</LegendKey>
        </div>
        <TableToggle on={table} onToggle={() => setTable((value) => !value)} />
      </div>

      {table ? (
        <div className="max-h-[236px] overflow-auto rounded-2xl border border-line">
          <table className="w-full text-left text-[13px]">
            <thead className="sticky top-0 bg-wash text-muted">
              <tr>
                {["Day", "Total", ...FORMAT_ORDER.map((format) => MEDIA_TYPE_LABEL[format])].map((heading) => (
                  <th key={heading} className="px-3 py-2 font-medium">
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {days.map((day) => (
                <tr key={day.date} className="border-t border-line">
                  <td className="px-3 py-1.5">
                    {weekdayShort(day.date)} {dayMonth(day.date)}
                  </td>
                  <td className="px-3 py-1.5 font-medium">{day.total}</td>
                  {FORMAT_ORDER.map((format) => (
                    <td key={format} className="px-3 py-1.5 text-muted">
                      {day[format]}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="relative pl-6" role="img" aria-label={`Posts scheduled per day for the next ${days.length} days`}>
          <div className="relative" style={{ height }}>
            {ticks.map((tick) => (
              <div key={tick} className="absolute inset-x-0" style={{ bottom: (tick / max) * height }}>
                <div className={cn("h-px w-full", tick === 0 ? "bg-[#c2c2c2]" : "bg-[#eeeeea]")} />
                <span className="absolute -left-6 -top-2 w-4 text-right text-[11px] tabular-nums text-faint">{tick}</span>
              </div>
            ))}
            <div className="absolute inset-0 grid" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
              {days.map((day, index) => {
                const rest = day.total - day.video;
                const unit = height / max;
                return (
                  <div
                    key={day.date}
                    tabIndex={0}
                    aria-label={`${weekdayShort(day.date)} ${dayMonth(day.date)}: ${day.total} posts, ${day.video} video`}
                    onPointerEnter={() => setActive(index)}
                    onPointerLeave={() => setActive((current) => (current === index ? null : current))}
                    onFocus={() => setActive(index)}
                    onBlur={() => setActive((current) => (current === index ? null : current))}
                    className={cn("relative flex cursor-default flex-col-reverse items-center gap-[2px] rounded-lg outline-none transition-colors", active === index && "bg-ink/[0.035]")}
                  >
                    {day.video > 0 ? <div className={cn("w-5 max-w-[60%]", rest === 0 && "rounded-t-[4px]")} style={{ height: Math.max(3, day.video * unit - (rest > 0 ? 2 : 0)), background: VIDEO }} /> : null}
                    {rest > 0 ? <div className="w-5 max-w-[60%] rounded-t-[4px]" style={{ height: Math.max(3, rest * unit), background: REST }} /> : null}
                    {active === index ? (
                      <div
                        className={cn(
                          "pointer-events-none absolute bottom-full z-10 mb-2 w-44 animate-fade rounded-2xl border border-line bg-surface p-3 text-left shadow-pop",
                          index < 2 ? "left-0" : index > days.length - 3 ? "right-0" : "left-1/2 -translate-x-1/2",
                        )}
                      >
                        <div className="text-[12px] text-muted">
                          {weekdayShort(day.date)} {dayMonth(day.date)}
                          {day.date === today ? " · Today" : ""}
                        </div>
                        <div className="mt-0.5 text-[15px] font-semibold text-ink">
                          {day.total} {day.total === 1 ? "post" : "posts"}
                        </div>
                        {day.total > 0 ? (
                          <div className="mt-2 space-y-1">
                            {FORMAT_ORDER.filter((format) => day[format] > 0).map((format) => (
                              <div key={format} className="flex items-center justify-between text-[12px]">
                                <span className="flex items-center gap-1.5 text-muted">
                                  <span className="h-0.5 w-3 rounded-full" style={{ background: format === "video" ? VIDEO : REST }} />
                                  {MEDIA_TYPE_LABEL[format]}
                                </span>
                                <span className="font-medium tabular-nums text-ink">{day[format]}</span>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="mt-1 text-[12px] text-faint">Nothing scheduled</div>
                        )}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
          <div className="mt-2 grid" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
            {days.map((day) => (
              <div key={day.date} className={cn("text-center text-[11px] leading-tight", day.date === today ? "font-semibold text-ink" : "text-faint")}>
                <div>{weekdayShort(day.date).slice(0, 2)}</div>
                <div className="tabular-nums">{Number(day.date.slice(8))}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** How the plan splits across formats: one bar, one block per format, share printed where it fits. */
export function FormatMix({ mix }: { mix: { format: MediaType; n: number }[] }) {
  const [table, setTable] = React.useState(false);
  const [active, setActive] = React.useState<MediaType | null>(null);
  const parts = FORMAT_ORDER.map((format) => ({ format, n: mix.find((item) => item.format === format)?.n ?? 0 })).filter((part) => part.n > 0);
  const total = parts.reduce((sum, part) => sum + part.n, 0);
  const share = (n: number) => Math.round((n / total) * 100);

  if (!total) return <p className="py-6 text-[13.5px] text-muted">Nothing is planned in this window yet.</p>;
  return (
    <div>
      <div className="mb-3 flex items-center justify-end">
        <TableToggle on={table} onToggle={() => setTable((value) => !value)} />
      </div>
      {table ? (
        <table className="w-full text-left text-[13px]">
          <thead className="text-muted">
            <tr>
              <th className="pb-2 font-medium">Format</th>
              <th className="pb-2 text-right font-medium">Posts</th>
              <th className="pb-2 text-right font-medium">Share</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {parts.map((part) => (
              <tr key={part.format} className="border-t border-line">
                <td className="py-1.5">{MEDIA_TYPE_LABEL[part.format]}</td>
                <td className="py-1.5 text-right">{part.n}</td>
                <td className="py-1.5 text-right text-muted">{share(part.n)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <>
          <div className="relative flex h-7 gap-[2px]" role="img" aria-label={parts.map((part) => `${MEDIA_TYPE_LABEL[part.format]} ${part.n} posts, ${share(part.n)}%`).join("; ")}>
            {parts.map((part) => (
              <div
                key={part.format}
                tabIndex={0}
                onPointerEnter={() => setActive(part.format)}
                onPointerLeave={() => setActive(null)}
                onFocus={() => setActive(part.format)}
                onBlur={() => setActive(null)}
                className={cn("relative flex min-w-[6px] items-center rounded-[4px] pl-2 text-[12px] font-semibold tabular-nums outline-none transition-opacity", active && active !== part.format && "opacity-45")}
                style={{ flexGrow: part.n, flexBasis: 0, background: FORMAT_COLOR[part.format], color: FORMAT_INK[part.format] }}
              >
                {share(part.n) >= 12 ? `${share(part.n)}%` : null}
                {active === part.format ? (
                  <div className="pointer-events-none absolute bottom-full left-0 z-10 mb-2 w-max animate-fade rounded-xl border border-line bg-surface px-3 py-2 text-left font-normal shadow-pop">
                    <div className="text-[13px] font-semibold text-ink">
                      {part.n} {part.n === 1 ? "post" : "posts"} · {share(part.n)}%
                    </div>
                    <div className="text-[12px] text-muted">{MEDIA_TYPE_LABEL[part.format]}</div>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
          <div className="mt-3.5 flex flex-wrap gap-x-4 gap-y-1.5">
            {parts.map((part) => (
              <LegendKey key={part.format} color={FORMAT_COLOR[part.format]}>
                {MEDIA_TYPE_LABEL[part.format]}
              </LegendKey>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
