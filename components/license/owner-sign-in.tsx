"use client";

// components/license/owner-sign-in.tsx: owner sign-in for the License problem page and /license when signed out.
// Uses the app's normal login (POST /api/auth/login stays reachable in the license-problem state, API.md L4).

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/auth-provider";
import { Field, inputCls, Notice } from "./ui";

export function OwnerSignIn({ onSignedIn }: { onSignedIn: () => void }) {
  const { login } = useAuth();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!identifier.trim() || !password) {
      setError("Enter your mobile number or email, and your password.");
      return;
    }
    setBusy(true);
    setError(null);
    const r = await login({ identifier: identifier.trim(), password });
    setBusy(false);
    if (r.success) onSignedIn();
    else if (r.action === "select_user") setError("More than one login uses these details. Sign in with your mobile number instead.");
    else setError(r.error ?? "Could not sign in. Check your details and try again.");
  }

  return (
    <form onSubmit={submit} className="space-y-3" noValidate>
      <Field id="owner-id" label="Mobile number or email">
        <input id="owner-id" className={inputCls} value={identifier} onChange={(e) => setIdentifier(e.target.value)} autoComplete="username" />
      </Field>
      <Field id="owner-pw" label="Password">
        <input id="owner-pw" type="password" className={inputCls} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
      </Field>
      {error && <Notice tone="danger">{error}</Notice>}
      <Button type="submit" disabled={busy} className="bg-red-600 hover:bg-red-700 text-white min-h-[44px]">{busy ? "Signing in..." : "Sign in"}</Button>
    </form>
  );
}
