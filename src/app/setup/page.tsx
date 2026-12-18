"use client";

import { useRouter } from "next/navigation";
import * as React from "react";
import { AuthCard } from "@/components/auth-card";
import { Button, Field, Input, Notice } from "@/components/ui";
import { api, errorMessage } from "@/lib/client";

export default function SetupPage() {
  const router = useRouter();
  const [form, setForm] = React.useState({ name: "", email: "", password: "", code: "" });
  const [needsCode, setNeedsCode] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    api<{ needsSetup: boolean; setupCodeRequired?: boolean }>("auth/state")
      .then((state) => {
        if (!state.needsSetup) router.replace("/login");
        setNeedsCode(!!state.setupCodeRequired);
        // The code may arrive in the link: /setup?code=…
        const fromLink = new URLSearchParams(window.location.search).get("code");
        if (fromLink) setForm((current) => ({ ...current, code: fromLink }));
      })
      .catch(() => {});
  }, [router]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("auth/setup", { body: form });
      router.replace("/");
    } catch (failure) {
      setError(errorMessage(failure));
      setBusy(false);
    }
  };
  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement>) => setForm((current) => ({ ...current, [key]: event.target.value }));

  return (
    <AuthCard title="Set up your workspace" subtitle="Create the first admin account. You can invite the rest of the marketing team afterwards." footer="This screen appears only once, before the first account exists.">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Your name">
          <Input required autoFocus autoComplete="name" value={form.name} onChange={set("name")} placeholder="First and last name" />
        </Field>
        <Field label="Work email">
          <Input type="email" required autoComplete="email" value={form.email} onChange={set("email")} placeholder="you@school.ge" />
        </Field>
        <Field label="Password" hint="At least 8 characters">
          <Input type="password" required minLength={8} autoComplete="new-password" value={form.password} onChange={set("password")} />
        </Field>
        {needsCode ? (
          <Field label="Setup code" hint="From whoever deployed the workspace">
            <Input required autoComplete="off" value={form.code} onChange={set("code")} />
          </Field>
        ) : null}
        {error ? <Notice tone="rose">{error}</Notice> : null}
        <Button type="submit" variant="primary" size="lg" loading={busy} className="w-full">
          Create workspace
        </Button>
      </form>
    </AuthCard>
  );
}
