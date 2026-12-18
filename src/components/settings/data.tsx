"use client";

import { Check, RotateCcw, ShieldCheck } from "lucide-react";
import * as React from "react";
import { toast } from "sonner";
import useSWR, { mutate as mutateAll } from "swr";
import { api, attempt } from "@/lib/client";
import { fileSize, timeAgo } from "@/lib/format";
import { useApp } from "../providers";
import { Button, Card, Input, Modal, Notice, SectionTitle } from "../ui";

interface ResetInfo {
  scopes: Record<string, string>;
  backups: { name: string; created_at: string; bytes: number }[];
}

const DETAIL: Record<string, string> = {
  events: "Every event, uploaded or imported, with its media and the brain's notes on it. Nothing in Google Drive is touched.",
  drive: "The service account or Google sign-in, the folder links, and all events and files that were imported from Drive.",
  generated: "The posting plan, every generated post with its captions and visuals, and all production briefs.",
  history: "The History page, the usage figures under AI models, and conversations with the brain.",
  examples: "The real posts you gave the brain, their screenshots, and the style guide learned from them.",
  brand: "Brandbook PDFs, logos, fonts and patterns. The school profile text and brand colours stay.",
};

export function DataSettings() {
  const { isAdmin, refresh } = useApp();
  const { data, mutate } = useSWR<ResetInfo>(isAdmin ? "workspace/reset" : null);
  const [picked, setPicked] = React.useState<string[]>([]);
  const [confirming, setConfirming] = React.useState(false);
  const [word, setWord] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  if (!isAdmin) return <Notice tone="amber">Only workspace admins can reset data.</Notice>;

  const toggle = (scope: string) => setPicked((current) => (current.includes(scope) ? current.filter((item) => item !== scope) : [...current, scope]));
  const reset = async () => {
    setBusy(true);
    const result = await attempt(() => api<{ backup: string; removed: Record<string, number> }>("workspace/reset", { body: { scopes: picked, confirm: word.trim().toUpperCase() } }));
    setBusy(false);
    if (!result) return;
    const summary = Object.entries(result.removed)
      .filter(([, count]) => count > 0)
      .map(([what, count]) => `${count} ${what.replace(/_/g, " ")}`)
      .join(", ");
    toast.success(`Cleared${summary ? `: ${summary}` : ""}. A safety copy was kept.`, { duration: 9000 });
    setConfirming(false);
    setPicked([]);
    setWord("");
    refresh();
    void mutate();
    // Every list in the workspace may have changed.
    void mutateAll(() => true);
  };
  const dropBackups = async () => {
    const done = await attempt(() => api("workspace/backups", { method: "DELETE" }));
    if (done) {
      toast.success("Safety copies deleted");
      void mutate();
    }
  };

  return (
    <div className="space-y-5">
      <Card className="p-6">
        <SectionTitle title="Reset data" hint="Clear out test runs and start again cleanly. Choose what to remove; everything else stays exactly as it is." />
        <div className="mt-5 flex items-start gap-3 rounded-[18px] bg-wash p-4 text-[13.5px] leading-relaxed text-ink-soft">
          <ShieldCheck className="mt-0.5 size-[18px] shrink-0 text-green-ink" />
          <span>
            Always kept: your team&apos;s accounts, the Claude and Gemini API keys, model choices, the school profiles and the Brain&apos;s instructions and playbooks. Before anything is removed, a safety copy of the database and the
            affected files is set aside on the server.
          </span>
        </div>
        <div className="mt-4 divide-y divide-line rounded-[18px] border border-line">
          {Object.entries(data?.scopes ?? {}).map(([scope, label]) => (
            <label key={scope} className="flex cursor-pointer items-start gap-3.5 px-4 py-3.5">
              <input type="checkbox" className="mt-1 size-4 accent-[#0d0d0f]" checked={picked.includes(scope)} onChange={() => toggle(scope)} />
              <span>
                <span className="block text-[14px] font-medium">{label}</span>
                <span className="block text-[12.5px] leading-relaxed text-muted">{DETAIL[scope]}</span>
              </span>
            </label>
          ))}
        </div>
        <div className="mt-4 flex justify-end">
          <Button variant="danger" icon={<RotateCcw />} disabled={!picked.length} onClick={() => setConfirming(true)}>
            Reset selected data
          </Button>
        </div>
      </Card>

      {data?.backups.length ? (
        <Card className="p-6">
          <SectionTitle
            title="Safety copies"
            hint="Kept on the server's disk from the last three resets, in case something was cleared by mistake. Ask whoever runs the server to restore one."
            action={
              <Button size="sm" variant="ghost" className="text-rose-ink" onClick={dropBackups}>
                Delete copies
              </Button>
            }
          />
          <ul className="mt-4 divide-y divide-line text-[13.5px]">
            {data.backups.map((backup) => (
              <li key={backup.name} className="flex items-center justify-between gap-4 py-2.5">
                <span className="flex items-center gap-2">
                  <Check className="size-3.5 text-green-ink" />
                  <span className="font-mono text-[12.5px]">backups/{backup.name}</span>
                </span>
                <span className="text-[12.5px] text-muted">
                  {timeAgo(backup.created_at)} · {fileSize(backup.bytes)}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <Modal
        open={confirming}
        onOpenChange={(open) => {
          setConfirming(open);
          if (!open) setWord("");
        }}
        title="Reset this data?"
        description="This removes the selected data from the workspace for everyone on the team."
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button variant="danger" loading={busy} disabled={word.trim().toUpperCase() !== "RESET"} onClick={reset}>
              Reset
            </Button>
          </>
        }
      >
        <ul className="list-disc space-y-1 pl-5 text-[13.5px] text-ink-soft">
          {picked.map((scope) => (
            <li key={scope}>{data?.scopes[scope]}</li>
          ))}
        </ul>
        <div className="mt-4">
          <label htmlFor="reset-word" className="mb-1.5 block text-[13px] font-medium">
            Type RESET to confirm
          </label>
          <Input id="reset-word" value={word} onChange={(event) => setWord(event.target.value)} autoComplete="off" autoFocus />
        </div>
      </Modal>
    </div>
  );
}
