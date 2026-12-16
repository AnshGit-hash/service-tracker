"use client";
// "Support contact shown to firms": GET/PUT /api/master-admin/settings/provider (API.md L2, ARCH P2.2.5).

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { masterAdminApi } from "./api";
import { errorMessage } from "./errors";
import { providerValid } from "./logic";
import { ErrorBlock, LoadingBlock } from "./shared";
import { CARD, INPUT, PRIMARY_BTN } from "./styles";
import { useLoad } from "./use-load";

export function ProviderContactCard() {
  const { toast } = useToast();
  const { data, loading, error, reload } = useLoad(() => masterAdminApi.getProvider(), "provider");
  const [form, setForm] = useState({ name: "", email: "", phone: "" });
  const [saved, setSaved] = useState(form);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const [seenData, setSeenData] = useState(data);
  if (data && seenData !== data) {
    const v = { name: data.provider?.name ?? "", email: data.provider?.email ?? "", phone: data.provider?.phone ?? "" };
    setSeenData(data); setForm(v); setSaved(v);
  }

  const dirty = form.name !== saved.name || form.email !== saved.email || form.phone !== saved.phone;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const p = providerValid(form);
    setProblem(p);
    if (p) return;
    setSaving(true);
    try {
      const res = await masterAdminApi.putProvider({ name: form.name.trim(), email: form.email.trim() || null, phone: form.phone.trim() || null });
      const v = { name: res.provider.name, email: res.provider.email ?? "", phone: res.provider.phone ?? "" };
      setForm(v); setSaved(v);
      toast({ title: "Saved", description: "Firms see the new contact within a few minutes. It was written to the audit log." });
    } catch (err) {
      toast({ title: "Could not save", description: errorMessage(err, "Nothing was changed."), variant: "destructive" });
    } finally { setSaving(false); }
  }

  return (
    <Card className={CARD}>
      <CardHeader>
        <CardTitle className="text-base">Support contact shown to firms</CardTitle>
        <CardDescription className="text-gray-400">Firms see this on their plan page and when they open a feature that is not included. No prices are shown.</CardDescription>
      </CardHeader>
      <CardContent>
        {loading && !data ? <LoadingBlock rows={2} /> : error && !data ? <ErrorBlock message="Could not load the support contact. Check your connection and try again." onRetry={reload} /> : (
          <form onSubmit={save} className="space-y-4" noValidate>
            <div className="grid gap-4 md:grid-cols-3">
              <div className="space-y-1"><Label htmlFor="prov-name" className="text-white">Name</Label><Input id="prov-name" value={form.name} maxLength={80} className={INPUT} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
              <div className="space-y-1"><Label htmlFor="prov-email" className="text-white">Email</Label><Input id="prov-email" type="email" value={form.email} className={INPUT} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
              <div className="space-y-1"><Label htmlFor="prov-phone" className="text-white">Phone</Label><Input id="prov-phone" type="tel" value={form.phone} className={INPUT} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></div>
            </div>
            {problem && <p role="alert" className="text-sm text-red-400">{problem}</p>}
            <Button type="submit" disabled={!dirty || saving} className={PRIMARY_BTN}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save contact"}</Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
