"use client";

import { Trash2, UserPlus } from "lucide-react";
import * as React from "react";
import { toast } from "sonner";
import useSWR from "swr";
import type { AppSettings, Platform, User } from "@/lib/types";
import { api, attempt } from "@/lib/client";
import { cn } from "@/lib/cn";
import { timeAgo } from "@/lib/format";
import { PlatformToggles } from "../idea-sheet";
import { useApp } from "../providers";
import { Avatar, Button, Card, Confirm, Field, Input, Notice, Pill, SectionTitle, Select } from "../ui";

const COMMON_ZONES = ["Asia/Tbilisi", "Europe/London", "Europe/Berlin", "Europe/Istanbul", "Europe/Moscow", "Asia/Dubai", "Asia/Yerevan", "Asia/Baku", "America/New_York", "UTC"];

export function PlanningSettings() {
  const { boot, refresh, isAdmin } = useApp();
  const { settings } = boot;
  const zones = React.useMemo(() => {
    let all: string[] = [];
    try {
      all = Intl.supportedValuesOf("timeZone");
    } catch {
      // Older browsers: the short list is enough.
    }
    return [...new Set([settings.timezone, ...COMMON_ZONES, ...all])];
  }, [settings.timezone]);
  const patch = async (body: Partial<AppSettings>) => {
    const saved = await attempt(() => api("settings", { method: "PATCH", body }));
    if (saved) refresh();
  };
  return (
    <div className="space-y-5">
      {!isAdmin ? <Notice tone="amber">Only workspace admins can change planning defaults.</Notice> : null}
      <Card className="divide-y divide-line">
        <div className="px-6 pb-4 pt-6">
          <SectionTitle title="Planning defaults" hint="What the planner assumes unless you tell it otherwise. Finer rules, such as posting times, belong in Brain as an instruction." />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div>
            <div className="text-[14px] font-medium">Time zone</div>
            <div className="text-[12.5px] text-muted">Decides what “today” is and how scheduled times are read.</div>
          </div>
          <Select value={settings.timezone} disabled={!isAdmin} onChange={(event) => patch({ timezone: event.target.value })} className="w-[240px]">
            {zones.map((zone) => (
              <option key={zone}>{zone}</option>
            ))}
          </Select>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div>
            <div className="text-[14px] font-medium">Feed posts per week</div>
            <div className="text-[12.5px] text-muted">The ceiling per school. Stories are not counted.</div>
          </div>
          <div className="flex gap-2">
            {[3, 4, 5, 6, 7].map((count) => (
              <button key={count} disabled={!isAdmin} onClick={() => patch({ planner: { ...settings.planner, postsPerWeek: count } })} className={cn("size-10 rounded-full border text-[13.5px] font-medium tabular-nums transition-colors", settings.planner.postsPerWeek === count ? "border-ink bg-ink text-white" : "border-line text-muted hover:border-line-strong hover:text-ink")}>
                {count}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div>
            <div className="text-[14px] font-medium">Platforms</div>
            <div className="text-[12.5px] text-muted">Selected by default for new ideas and posts.</div>
          </div>
          <PlatformToggles value={settings.planner.defaultPlatforms} onChange={(defaultPlatforms: Platform[]) => isAdmin && patch({ planner: { ...settings.planner, defaultPlatforms } })} />
        </div>
      </Card>
    </div>
  );
}

export function TeamSettings() {
  const { boot, isAdmin } = useApp();
  const { data: users, mutate } = useSWR<User[]>(isAdmin ? "users" : null);
  const [form, setForm] = React.useState({ name: "", email: "", password: "", role: "member" });
  const [busy, setBusy] = React.useState(false);
  const [removing, setRemoving] = React.useState<User | null>(null);
  if (!isAdmin) return <Notice tone="amber">Only workspace admins can manage the team.</Notice>;
  const add = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    const user = await attempt(() => api<User>("users", { body: form }));
    setBusy(false);
    if (user) {
      toast.success(`${user.name} can now sign in`);
      setForm({ name: "", email: "", password: "", role: "member" });
      void mutate();
    }
  };
  return (
    <div className="space-y-5">
      <Card className="p-6">
        <SectionTitle title="Team" hint="Everyone here can use the whole workspace. Admins can also change connections, models and the team." />
        <ul className="mt-4 divide-y divide-line">
          {users?.map((user) => (
            <li key={user.id} className="flex items-center gap-3 py-3">
              <Avatar name={user.name} size={36} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-medium">
                  {user.name}
                  {user.id === boot.user.id ? <span className="ml-1.5 text-[12px] font-normal text-faint">you</span> : null}
                </span>
                <span className="block truncate text-[12.5px] text-muted">{user.email}</span>
              </span>
              <span className="hidden text-[12px] text-faint sm:block">{user.last_login_at ? `Signed in ${timeAgo(user.last_login_at)}` : "Has not signed in yet"}</span>
              <Pill tone={user.role === "admin" ? "ink" : "neutral"}>{user.role === "admin" ? "Admin" : "Member"}</Pill>
              <Button size="icon-sm" variant="ghost" aria-label={`Remove ${user.name}`} disabled={user.id === boot.user.id} onClick={() => setRemoving(user)} className="text-faint hover:text-rose-ink">
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      </Card>
      <Card className="p-6">
        <SectionTitle title="Add someone" hint="Choose a temporary password and send it to them. They can change it under Account." />
        <form onSubmit={add} className="mt-4 grid gap-3 md:grid-cols-[1fr_1.2fr_1fr_130px_auto] md:items-end">
          <Field label="Name">
            <Input required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
          </Field>
          <Field label="Email">
            <Input required type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} />
          </Field>
          <Field label="Temporary password">
            <Input required minLength={8} value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} placeholder="8+ characters" />
          </Field>
          <Field label="Role">
            <Select value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value })}>
              <option value="member">Member</option>
              <option value="admin">Admin</option>
            </Select>
          </Field>
          <Button type="submit" variant="primary" icon={<UserPlus />} loading={busy}>
            Add
          </Button>
        </form>
      </Card>
      <Confirm
        open={!!removing}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={`Remove ${removing?.name ?? ""}?`}
        confirmLabel="Remove"
        onConfirm={async () => {
          if (!removing) return;
          const done = await attempt(() => api(`users/${removing.id}`, { method: "DELETE" }));
          if (done) {
            toast.success("Removed");
            void mutate();
          }
        }}
      >
        They will be signed out and can no longer open the workspace. Their past work stays in the history.
      </Confirm>
    </div>
  );
}

export function AccountSettings() {
  const { boot, refresh, isAdmin } = useApp();
  const [name, setName] = React.useState(boot.user.name);
  const [workspace, setWorkspace] = React.useState(boot.settings.workspaceName);
  const [password, setPassword] = React.useState({ current: "", next: "" });
  const [busy, setBusy] = React.useState<string | null>(null);
  const save = async (key: string, work: () => Promise<unknown>, message: string) => {
    setBusy(key);
    const done = await attempt(work);
    setBusy(null);
    if (done) {
      toast.success(message);
      refresh();
    }
    return !!done;
  };
  return (
    <div className="space-y-5">
      <Card className="p-6">
        <SectionTitle title="Your account" hint={boot.user.email} />
        <div className="mt-4 flex max-w-md items-end gap-2">
          <Field label="Name" className="flex-1">
            <Input value={name} onChange={(event) => setName(event.target.value)} />
          </Field>
          <Button loading={busy === "name"} disabled={!name.trim() || name.trim() === boot.user.name} onClick={() => save("name", () => api("account", { method: "PATCH", body: { name } }), "Name updated")}>
            Save
          </Button>
        </div>
        <form
          className="mt-6 grid max-w-2xl gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
          onSubmit={async (event) => {
            event.preventDefault();
            if (await save("password", () => api("account", { method: "PATCH", body: { password: password.next, current: password.current } }), "Password changed")) setPassword({ current: "", next: "" });
          }}
        >
          <Field label="Current password">
            <Input type="password" autoComplete="current-password" required value={password.current} onChange={(event) => setPassword({ ...password, current: event.target.value })} />
          </Field>
          <Field label="New password" hint="8+ characters">
            <Input type="password" autoComplete="new-password" required minLength={8} value={password.next} onChange={(event) => setPassword({ ...password, next: event.target.value })} />
          </Field>
          <Button type="submit" loading={busy === "password"}>
            Change password
          </Button>
        </form>
      </Card>
      {isAdmin ? (
        <Card className="p-6">
          <SectionTitle title="Workspace name" hint="Shown in the sidebar and in the brain's own description of where it works." />
          <div className="mt-4 flex max-w-md items-end gap-2">
            <Field label="Name" className="flex-1">
              <Input value={workspace} maxLength={40} onChange={(event) => setWorkspace(event.target.value)} />
            </Field>
            <Button loading={busy === "workspace"} disabled={!workspace.trim() || workspace.trim() === boot.settings.workspaceName} onClick={() => save("workspace", () => api("settings", { method: "PATCH", body: { workspaceName: workspace.trim() } }), "Workspace renamed")}>
              Save
            </Button>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
