"use client";

import { Check, KeyRound } from "lucide-react";
import * as React from "react";
import { toast } from "sonner";
import useSWR from "swr";
import type { AppSettings, ModelSettings, SecretInfo } from "@/lib/types";
import { CLAUDE_MODEL_SUGGESTIONS, EFFORT_LEVELS, GEMINI_IMAGE_SUGGESTIONS, GEMINI_TEXT_SUGGESTIONS } from "@/lib/constants";
import { api, attempt } from "@/lib/client";
import { useApp } from "../providers";
import { Button, Card, Input, Notice, Pill, SectionTitle, Segmented, Select, Switch } from "../ui";

interface ModelOption {
  id: string;
  label: string;
  image?: boolean;
}

function KeyCard({ name, title, hint, placeholder, info, where }: { name: "anthropic" | "gemini"; title: string; hint: string; placeholder: string; info: SecretInfo; where: string }) {
  const { refresh, isAdmin } = useApp();
  const [value, setValue] = React.useState("");
  const [editing, setEditing] = React.useState(false);
  const [busy, setBusy] = React.useState<"save" | "test" | "remove" | null>(null);
  const provider = name === "anthropic" ? "claude" : "gemini";

  const save = async (next: string | null) => {
    setBusy(next ? "save" : "remove");
    const saved = await attempt(() => api("settings/secret", { body: { name, value: next } }));
    setBusy(null);
    if (!saved) return;
    setValue("");
    setEditing(false);
    refresh();
    if (!next) {
      toast.success(`${title} key removed`);
      return;
    }
    // Check the key straight away so a typo shows up now, not at the first generation.
    const result = await attempt(() => api<{ ok: boolean; message: string }>("settings/test", { body: { provider } }));
    if (result) (result.ok ? toast.success : toast.error)(result.ok ? `${title} connected. ${result.message.replace("Connected. ", "")}` : result.message, { duration: 8000 });
  };
  const test = async () => {
    setBusy("test");
    const result = await attempt(() => api<{ ok: boolean; message: string }>("settings/test", { body: { provider } }));
    setBusy(null);
    if (result) (result.ok ? toast.success : toast.error)(result.message, { duration: 8000 });
  };

  return (
    <div className="rounded-[20px] border border-line p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-[15.5px] font-medium">{title}</h3>
          <p className="mt-0.5 text-[12.5px] leading-snug text-muted">{hint}</p>
        </div>
        {info.set ? <Pill tone="green" icon={<Check />}>Connected</Pill> : <Pill tone="outline">Not connected</Pill>}
      </div>
      {info.set && !editing ? (
        <div className="mt-4">
          <div className="flex h-10 items-center gap-2 rounded-[14px] bg-wash px-3 font-mono text-[12.5px] text-muted">
            <KeyRound className="size-3.5 shrink-0" />
            <span className="truncate">•••••••••••• {info.hint?.replace("…", "")}</span>
            {info.source === "env" ? <span className="ml-auto shrink-0 font-sans text-[11.5px] text-faint">from server environment</span> : null}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <Button size="sm" loading={busy === "test"} onClick={test}>
              Test connection
            </Button>
            {isAdmin && info.source === "settings" ? (
              <>
                <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
                  Replace key
                </Button>
                <Button size="sm" variant="ghost" loading={busy === "remove"} onClick={() => save(null)} className="text-rose-ink">
                  Remove
                </Button>
              </>
            ) : null}
          </div>
        </div>
      ) : (
        <form
          className="mt-4 flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (value.trim()) void save(value);
          }}
        >
          <Input type="password" autoComplete="off" value={value} disabled={!isAdmin} onChange={(event) => setValue(event.target.value)} placeholder={placeholder} aria-label={`${title} API key`} className="font-mono text-[13px]" />
          {editing ? (
            <Button variant="ghost" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          ) : null}
          <Button type="submit" variant="primary" loading={busy === "save"} disabled={!isAdmin || value.trim().length < 10}>
            Connect
          </Button>
        </form>
      )}
      <p className="mt-3 text-[12px] leading-snug text-faint">{where}</p>
    </div>
  );
}

function ModelSelect({ value, options, onChange, disabled }: { value: string; options: ModelOption[]; onChange: (value: string) => void; disabled?: boolean }) {
  const [custom, setCustom] = React.useState(false);
  const [text, setText] = React.useState(value);
  const known = options.some((option) => option.id === value);
  if (custom) {
    return (
      <form
        className="flex gap-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          if (text.trim()) onChange(text.trim());
          setCustom(false);
        }}
      >
        <Input autoFocus value={text} onChange={(event) => setText(event.target.value)} placeholder="Exact model id" className="h-9 font-mono text-[12.5px]" />
        <Button size="sm" type="submit" variant="primary">
          Set
        </Button>
      </form>
    );
  }
  return (
    <Select
      value={value}
      disabled={disabled}
      onChange={(event) => {
        if (event.target.value === "__custom") {
          setText(value);
          setCustom(true);
        } else onChange(event.target.value);
      }}
    >
      {!known ? <option value={value}>{value}</option> : null}
      {options.map((option) => (
        <option key={option.id} value={option.id}>
          {option.label}
        </option>
      ))}
      <option value="__custom">Other model id…</option>
    </Select>
  );
}

function Row({ task, detail, engine, children }: { task: string; detail: string; engine: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="grid items-center gap-x-5 gap-y-2 px-6 py-4 md:grid-cols-[minmax(0,1fr)_150px_minmax(0,1.35fr)]">
      <div>
        <div className="text-[14px] font-medium">{task}</div>
        <div className="text-[12.5px] leading-snug text-muted">{detail}</div>
      </div>
      <div>{engine}</div>
      <div>{children}</div>
    </div>
  );
}

function mergeOptions(live: ModelOption[] | undefined, suggestions: ModelOption[]): ModelOption[] {
  const seen = new Set<string>();
  return [...suggestions, ...(live ?? [])].filter((option) => (seen.has(option.id) ? false : (seen.add(option.id), true)));
}

export function ModelsSettings() {
  const { boot, refresh, isAdmin } = useApp();
  const { models, effort } = boot.settings;
  const { data: claudeLive } = useSWR<{ models: ModelOption[] }>(boot.providers.claude.set ? "settings/models?provider=claude" : null);
  const { data: geminiLive } = useSWR<{ models: ModelOption[] }>(boot.providers.gemini.set ? "settings/models?provider=gemini" : null);
  const { data: usage } = useSWR<{ byModel: { provider: string; model: string; calls: number; input_tokens: number; output_tokens: number; cached_tokens: number; failures: number }[] }>(isAdmin ? "settings/usage" : null);

  const claude = mergeOptions(claudeLive?.models, CLAUDE_MODEL_SUGGESTIONS);
  const geminiText = mergeOptions(geminiLive?.models.filter((model) => !model.image), GEMINI_TEXT_SUGGESTIONS);
  const geminiImage = mergeOptions(geminiLive?.models.filter((model) => model.image), GEMINI_IMAGE_SUGGESTIONS);

  const patch = async (body: Partial<AppSettings>) => {
    const saved = await attempt(() => api("settings", { method: "PATCH", body }));
    if (saved) refresh();
  };
  const setModel = (key: keyof ModelSettings) => (value: string) => patch({ models: { ...models, [key]: value } });
  const effortSelect = (key: keyof AppSettings["effort"]) => (
    <Select value={effort[key]} disabled={!isAdmin} onChange={(event) => patch({ effort: { ...effort, [key]: event.target.value } })} aria-label="Effort" className="w-[142px] shrink-0">
      {EFFORT_LEVELS.map((level) => (
        <option key={level} value={level}>
          {level === "xhigh" ? "Extra high" : level[0].toUpperCase() + level.slice(1)} effort
        </option>
      ))}
    </Select>
  );
  const claudeTag = <Pill tone="violet">Claude</Pill>;
  const geminiTag = <Pill tone="sky">Gemini</Pill>;

  return (
    <div className="space-y-5">
      {!isAdmin ? <Notice tone="amber">Only workspace admins can change AI connections and models.</Notice> : null}
      <Card className="p-6">
        <SectionTitle title="Connections" hint="Keys are stored encrypted on this server and are never shown again after saving." />
        <div className="mt-5 grid gap-4 lg:grid-cols-2">
          <KeyCard name="anthropic" title="Claude" hint="The brain: knowledge, planning, visual design, briefs, chat." placeholder="sk-ant-…" info={boot.providers.claude} where="Create a key in the Claude Console under API keys." />
          <KeyCard name="gemini" title="Gemini" hint="Copywriting, watching video footage, and optional image generation." placeholder="AIza…" info={boot.providers.gemini} where="Create a key in Google AI Studio under Get API key." />
        </div>
      </Card>

      <Card className="divide-y divide-line">
        <div className="px-6 pb-4 pt-6">
          <SectionTitle title="Which model does what" hint="Each job is routed to one engine. The lists show what your keys can use right now; any other model id can be typed in." />
        </div>
        <Row task="Copywriting" detail="Captions for Instagram, Facebook and LinkedIn, plus on-visual text and reel plans." engine={<Segmented size="sm" value={models.copyProvider} onChange={(copyProvider) => isAdmin && patch({ models: { ...models, copyProvider } })} options={[{ value: "gemini", label: "Gemini" }, { value: "claude", label: "Claude" }]} />}>
          {models.copyProvider === "gemini" ? <ModelSelect value={models.copyGemini} options={geminiText} onChange={setModel("copyGemini")} disabled={!isAdmin} /> : <ModelSelect value={models.copyClaude} options={claude} onChange={setModel("copyClaude")} disabled={!isAdmin} />}
        </Row>
        <Row
          task="Post visuals"
          detail={models.visualEngine === "claude" ? "Claude designs each visual as a layout with your real photos, logo and fonts; it exports as a pixel-exact PNG and the text stays editable." : "Gemini's image model paints a finished image from the brief, a photo and the logo. Text is baked in and cannot be edited."}
          engine={<Segmented size="sm" value={models.visualEngine} onChange={(visualEngine) => isAdmin && patch({ models: { ...models, visualEngine } })} options={[{ value: "claude", label: "Claude" }, { value: "gemini", label: "Gemini" }]} />}
        >
          <div className="flex gap-2">
            <div className="min-w-0 flex-1">{models.visualEngine === "claude" ? <ModelSelect value={models.visual} options={claude} onChange={setModel("visual")} disabled={!isAdmin} /> : <ModelSelect value={models.image} options={geminiImage} onChange={setModel("image")} disabled={!isAdmin} />}</div>
            {models.visualEngine === "claude" ? effortSelect("visual") : null}
          </div>
        </Row>
        <Row task="Post ideas and scheduling" detail="Reads the events and builds the posting plan in the format you choose." engine={claudeTag}>
          <div className="flex gap-2">
            <div className="min-w-0 flex-1">
              <ModelSelect value={models.planner} options={claude} onChange={setModel("planner")} disabled={!isAdmin} />
            </div>
            {effortSelect("planner")}
          </div>
        </Row>
        <Row task="Production briefs" detail="Writes the brief from the footage log, the event and the team's wishes." engine={claudeTag}>
          <div className="flex gap-2">
            <div className="min-w-0 flex-1">
              <ModelSelect value={models.brief} options={claude} onChange={setModel("brief")} disabled={!isAdmin} />
            </div>
            {effortSelect("brief")}
          </div>
        </Row>
        <Row task="Watching video" detail="Logs each clip shot by shot, with timecodes and usable soundbites." engine={geminiTag}>
          <ModelSelect value={models.video} options={geminiText} onChange={setModel("video")} disabled={!isAdmin} />
        </Row>
        <Row task="Looking at photos and screenshots" detail="Describes each event photo and reads the screenshots of published posts given as examples." engine={claudeTag}>
          <ModelSelect value={models.vision} options={claude} onChange={setModel("vision")} disabled={!isAdmin} />
        </Row>
        <Row task="Reading events and brandbooks" detail="Turns Drive notes into event records and brandbooks into a brand kit; learns each school's style guide from its post examples." engine={claudeTag}>
          <ModelSelect value={models.extract} options={claude} onChange={setModel("extract")} disabled={!isAdmin} />
        </Row>
        <Row task="Ask the brain" detail="The chat in Brain." engine={claudeTag}>
          <div className="flex gap-2">
            <div className="min-w-0 flex-1">
              <ModelSelect value={models.brain} options={claude} onChange={setModel("brain")} disabled={!isAdmin} />
            </div>
            {effortSelect("brain")}
          </div>
        </Row>
        <div className="flex items-center justify-between gap-6 px-6 py-4">
          <div>
            <div className="text-[14px] font-medium">Fallback when Claude declines</div>
            <div className="max-w-2xl text-[12.5px] leading-snug text-muted">If Claude&apos;s safety checks decline a request, the same request is retried on a substitute Claude model inside the same call, so a false alarm does not stop your work. Uses an Anthropic beta feature.</div>
          </div>
          <Switch checked={boot.settings.refusalFallback} disabled={!isAdmin} onCheckedChange={(refusalFallback) => patch({ refusalFallback })} label="Fallback when Claude declines" />
        </div>
      </Card>

      {isAdmin ? (
        <Card className="p-6">
          <SectionTitle title="Usage, last 30 days" hint="Calls made by this workspace. Billing happens in your Anthropic and Google accounts." />
          {usage?.byModel.length ? (
            <div className="mt-4 overflow-hidden rounded-2xl border border-line">
              <table className="w-full text-left text-[13px]">
                <thead className="bg-wash text-muted">
                  <tr>
                    {["Model", "Calls", "Tokens in", "of which cached", "Tokens out", "Failed"].map((heading, index) => (
                      <th key={heading} className={`px-4 py-2.5 font-medium ${index ? "text-right" : ""}`}>
                        {heading}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="tabular-nums">
                  {usage.byModel.map((row) => (
                    <tr key={`${row.provider}:${row.model}`} className="border-t border-line">
                      <td className="px-4 py-2.5">
                        <span className="flex items-center gap-2">
                          {row.provider === "claude" ? claudeTag : geminiTag}
                          <span className="font-mono text-[12.5px]">{row.model}</span>
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right">{row.calls.toLocaleString()}</td>
                      <td className="px-4 py-2.5 text-right">{row.input_tokens.toLocaleString()}</td>
                      <td className="px-4 py-2.5 text-right text-muted">{row.cached_tokens.toLocaleString()}</td>
                      <td className="px-4 py-2.5 text-right">{row.output_tokens.toLocaleString()}</td>
                      <td className={`px-4 py-2.5 text-right ${row.failures ? "text-rose-ink" : "text-faint"}`}>{row.failures}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="mt-4 rounded-2xl bg-wash px-4 py-4 text-[13px] text-muted">No calls yet.</p>
          )}
        </Card>
      ) : null}
    </div>
  );
}
