"use client";

import { useRouter } from "next/navigation";
import * as React from "react";
import { AuthCard } from "@/components/auth-card";
import { Button, Field, Input, Notice } from "@/components/ui";
import { api, errorMessage } from "@/lib/client";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    api<{ needsSetup: boolean; user: unknown }>("auth/state")
      .then((state) => {
        if (state.needsSetup) router.replace("/setup");
        else if (state.user) router.replace("/");
      })
      .catch(() => {});
  }, [router]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("auth/login", { body: { email, password } });
      router.replace("/");
    } catch (failure) {
      setError(errorMessage(failure));
      setBusy(false);
    }
  };

  return (
    <AuthCard title="Welcome back" subtitle="Sign in to the marketing workspace for BGA and BIST." footer="Need access? Ask a workspace admin to add you in Settings.">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Email">
          <Input type="email" autoComplete="email" required autoFocus value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@school.ge" />
        </Field>
        <Field label="Password">
          <Input type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} />
        </Field>
        {error ? <Notice tone="rose">{error}</Notice> : null}
        <Button type="submit" variant="primary" size="lg" loading={busy} className="w-full">
          Sign in
        </Button>
      </form>
    </AuthCard>
  );
}
