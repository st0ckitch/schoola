"use client";

import { Trash2 } from "lucide-react";
import * as React from "react";
import { toast } from "sonner";
import type { Instruction, MediaType, Playbook } from "@/lib/types";
import { INSTRUCTION_TOPICS, MEDIA_TYPES } from "@/lib/constants";
import { api, attempt } from "@/lib/client";
import { timeAgo } from "@/lib/format";
import { useApp } from "./providers";
import { Button, Confirm, Field, Input, Segmented, Select, Sheet, Switch, Textarea } from "./ui";

type Rule = Instruction | Playbook;

interface Props {
  kind: "instruction" | "playbook";
  /** An existing rule to edit, "new" to create one, or null when closed. */
  target: Rule | "new" | null;
  /** Pre-selected topic or media type for a new rule. */
  preset?: string;
  topics?: string[];
  onClose: () => void;
  onSaved: () => void;
}

/** The side panel used to write and edit both house rules (Brain) and format playbooks (Post Generator). */
export function RuleEditor({ kind, target, preset, topics = [], onClose, onSaved }: Props) {
  const { boot } = useApp();
  const existing = target && target !== "new" ? target : null;
  const [form, setForm] = React.useState({ title: "", content: "", scope: "all", group: "", enabled: true });
  const [busy, setBusy] = React.useState(false);
  const [confirm, setConfirm] = React.useState(false);
  const [customTopic, setCustomTopic] = React.useState(false);

  React.useEffect(() => {
    if (!target) return;
    const group = existing ? ("topic" in existing ? existing.topic : existing.media_type) : (preset ?? (kind === "instruction" ? INSTRUCTION_TOPICS[0] : "video"));
    setForm({ title: existing?.title ?? "", content: existing?.content ?? "", scope: existing?.scope ?? "all", group, enabled: existing?.enabled ?? true });
    setCustomTopic(false);
  }, [target, existing, preset, kind]);

  const path = kind === "instruction" ? "instructions" : "playbooks";
  const topicOptions = [...new Set([...INSTRUCTION_TOPICS, ...topics, form.group].filter(Boolean))];

  const save = async () => {
    setBusy(true);
    const body = { title: form.title, content: form.content, scope: form.scope, enabled: form.enabled, ...(kind === "instruction" ? { topic: form.group } : { media_type: form.group as MediaType }) };
    const saved = await attempt(() => api(existing ? `${path}/${existing.id}` : path, { method: existing ? "PATCH" : "POST", body }));
    setBusy(false);
    if (saved) {
      toast.success(existing ? "Saved" : kind === "instruction" ? "Instruction added" : "Playbook added");
      onSaved();
      onClose();
    }
  };

  return (
    <>
      <Sheet
        open={!!target}
        onOpenChange={(open) => !open && onClose()}
        width={680}
        title={existing ? existing.title : kind === "instruction" ? "New instruction" : "New playbook"}
        footer={
          <>
            {existing ? (
              <Button variant="ghost" size="icon" aria-label="Delete" onClick={() => setConfirm(true)} className="text-muted hover:text-rose-ink">
                <Trash2 />
              </Button>
            ) : (
              <span />
            )}
            <div className="flex gap-2">
              <Button variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button variant="primary" loading={busy} disabled={!form.title.trim() || !form.content.trim() || !form.group.trim()} onClick={save}>
                {existing ? "Save changes" : "Add"}
              </Button>
            </div>
          </>
        }
      >
        <div className="space-y-5">
          <Field label="Title">
            <Input data-autofocus value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} placeholder={kind === "instruction" ? "How we talk about exam results" : "Reel playbook"} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            {kind === "instruction" ? (
              <Field label="Topic">
                {customTopic ? (
                  <Input value={form.group} onChange={(event) => setForm({ ...form, group: event.target.value })} placeholder="New topic name" />
                ) : (
                  <Select
                    value={form.group}
                    onChange={(event) => {
                      if (event.target.value === "__new") {
                        setCustomTopic(true);
                        setForm({ ...form, group: "" });
                      } else setForm({ ...form, group: event.target.value });
                    }}
                  >
                    {topicOptions.map((topic) => (
                      <option key={topic} value={topic}>
                        {topic}
                      </option>
                    ))}
                    <option value="__new">New topic…</option>
                  </Select>
                )}
              </Field>
            ) : (
              <Field label="Media type">
                <Select value={form.group} onChange={(event) => setForm({ ...form, group: event.target.value })}>
                  {MEDIA_TYPES.map((type) => (
                    <option key={type.id} value={type.id}>
                      {type.label}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <Field label="Applies to">
              <Segmented className="w-full" value={form.scope} onChange={(scope) => setForm({ ...form, scope })} options={[{ value: "all", label: "Both schools" }, ...boot.schools.map((school) => ({ value: school.id, label: school.short_name }))]} />
            </Field>
          </div>
          <Field label={kind === "instruction" ? "Instruction" : "Instructions for this format"} hint="Plain language. The brain follows it literally.">
            <Textarea
              autoGrow
              rows={14}
              value={form.content}
              onChange={(event) => setForm({ ...form, content: event.target.value })}
              placeholder={kind === "instruction" ? "Write it the way you would brief a new colleague: what to do, what never to do, and why." : "Structure, specs, design rules and caption rules for this format."}
              className="min-h-[320px] text-[14px]"
            />
          </Field>
          <div className="flex items-center justify-between rounded-2xl border border-line px-4 py-3">
            <div>
              <div className="text-[13.5px] font-medium">Active</div>
              <div className="text-[12.5px] text-muted">{form.enabled ? "The brain reads this before every task." : "Kept on file, but the brain ignores it."}</div>
            </div>
            <Switch checked={form.enabled} onCheckedChange={(enabled) => setForm({ ...form, enabled })} label="Active" />
          </div>
          {existing ? (
            <p className="text-[12px] text-faint">
              Last edited {timeAgo(existing.updated_at)}
              {existing.updated_by ? ` by ${existing.updated_by}` : ""}.
            </p>
          ) : null}
        </div>
      </Sheet>
      <Confirm
        open={confirm}
        onOpenChange={setConfirm}
        title={kind === "instruction" ? "Delete this instruction?" : "Delete this playbook?"}
        onConfirm={async () => {
          if (!existing) return;
          const done = await attempt(() => api(`${path}/${existing.id}`, { method: "DELETE" }));
          if (done) {
            toast.success("Deleted");
            onSaved();
            onClose();
          }
        }}
      >
        The brain will stop following “{existing?.title}”. To pause it instead, switch it off.
      </Confirm>
    </>
  );
}
