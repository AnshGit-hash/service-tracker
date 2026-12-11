"use client";

// components/license/paste-key-form.tsx: paste a new license key (owner only). Used by /license and /license-problem.

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { licenseApi, type LicenseView } from "./api";
import { reasonCopy, type ProviderInfo } from "./messages";
import { Field, keyBoxCls, Notice } from "./ui";

export function PasteKeyForm({ provider, onApplied }: { provider: ProviderInfo; onApplied: (v: LicenseView) => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ title: string; body: string } | null>(null);
  const [okMsg, setOkMsg] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setOkMsg(null);
    if (!text.trim()) {
      setError({ title: "Paste your new key first.", body: "" });
      return;
    }
    setBusy(true);
    setError(null);
    const r = await licenseApi.paste(text.trim());
    setBusy(false);
    if (r.ok) {
      setText("");
      setOkMsg(`New key accepted${typeof r.data.seq === "number" ? ` (version ${r.data.seq})` : ""}. New features appear within a minute. Nothing needs restarting and no data changes.`);
      onApplied(r.data);
      return;
    }
    if (r.code === "LICENSE_INVALID" || r.reason) {
      const c = reasonCopy(r.reason, { provider: provider.name });
      setError({ title: c.title, body: c.body });
    } else if (r.status === 401 || r.status === 403) {
      setError({ title: "Only the owner can add a key.", body: "Sign in as the owner and try again." });
    } else {
      setError({ title: "The key could not be applied.", body: r.error ?? "Please try again." });
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3" noValidate>
      <Field id="new-key" label="New license key" help="Paste the whole key you were sent. Your current features stay as they are until it is accepted." error={null}>
        <textarea
          id="new-key" value={text} onChange={(e) => setText(e.target.value)} className={keyBoxCls} spellCheck={false}
          autoComplete="off" aria-describedby="new-key-help" placeholder="SCL1..."
        />
      </Field>
      {error && <Notice tone="danger" title={error.title}>{error.body}</Notice>}
      {okMsg && <Notice tone="success">{okMsg}</Notice>}
      <Button type="submit" disabled={busy} className="bg-red-600 hover:bg-red-700 text-white min-h-[44px]">
        {busy ? "Checking..." : "Apply key"}
      </Button>
    </form>
  );
}
