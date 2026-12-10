"use client";
// Renewal: PUT /api/master-admin/firms/[id]/access. Never changes users, except the ones the Founder ticks
// from legacyExpiryDeactivation (none pre-ticked). DECISIONS 2026-12-10/11.

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { masterAdminApi } from "./api";
import { accessMessage, formatDay, isIsoDate, previewAccess, reactivationIds } from "./logic";
import { ErrorBlock, LoadingBlock, Notice, StateChip } from "./shared";
import { DIALOG, INPUT, OUTLINE_BTN, PRIMARY_BTN } from "./styles";
import { useLoad } from "./use-load";
import type { Lifecycle } from "./types";

interface Props {
  firm: { id: string; name: string };
  lifecycle: Lifecycle;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRenewed: () => void;
}

export function RenewalDialog({ firm, lifecycle, open, onOpenChange, onRenewed }: Props) {
  const { toast } = useToast();
  const { data, loading, error, reload } = useLoad(() => (open ? masterAdminApi.getAccess(firm.id) : Promise.resolve(null)), `${open}-${firm.id}`);
  const [date, setDate] = useState("");
  const [note, setNote] = useState("");
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);

  const formKey = `${open}|${data ? data.access.expiresOn ?? "none" : "loading"}`;
  const [seenKey, setSeenKey] = useState(formKey);
  if (seenKey !== formKey) { setSeenKey(formKey); if (open) { setDate(data?.access.expiresOn ?? ""); setNote(""); setPicked({}); } }

  const users = data?.legacyExpiryDeactivation?.users ?? [];
  const dateOk = date === "" || isIsoDate(date);
  const preview = date && dateOk ? previewAccess(date, lifecycle) : null;

  async function submit() {
    setSaving(true);
    try {
      const ids = reactivationIds(picked, users.map((u) => u.id));
      const res = await masterAdminApi.putAccess(firm.id, { expiryDate: date || null, note: note.trim() || undefined, ...(ids.length ? { reactivateUserIds: ids } : {}) });
      toast({ title: "Saved", description: `End date updated.${res.reactivated ? ` ${res.reactivated} user(s) switched back on.` : ""} No other user was changed.` });
      onOpenChange(false);
      onRenewed();
    } catch (e) {
      toast({ title: "Could not save. Nothing was changed.", description: e instanceof Error ? e.message : undefined, variant: "destructive" });
    } finally { setSaving(false); }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={`${DIALOG} max-w-lg max-h-[90vh] overflow-y-auto`}>
        <DialogHeader>
          <DialogTitle>Renew or change end date</DialogTitle>
          <DialogDescription className="text-gray-300">{firm.name}. Renewals are set by hand. Record the payment under Payments.</DialogDescription>
        </DialogHeader>
        {loading && !data ? <LoadingBlock rows={3} /> : error && !data ? <ErrorBlock message="Could not load this firm's access. Nothing was changed." onRetry={reload} /> : (
          <div className="space-y-4">
            {data && <div className="flex items-center gap-2 text-sm text-gray-300"><StateChip state={data.access.state} /><span>{accessMessage(data.access)}</span></div>}
            <div className="space-y-1">
              <Label htmlFor="renew-date" className="text-white">Plan ends on</Label>
              <Input id="renew-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className={INPUT} aria-invalid={!dateOk} />
              <p className="text-xs text-gray-400">Leave empty for no end date. Dates are end of day, India time.</p>
              {preview && <p className="text-sm text-gray-200" aria-live="polite">After saving: <b>{preview.state === "active" ? "Active" : preview.state === "grace" ? "Grace period" : preview.state === "readOnly" ? "Read-only" : "Blocked"}</b> until {formatDay(preview.state === "active" ? preview.expiresOn : preview.state === "grace" ? preview.graceEndsOn : preview.readOnlyEndsOn)}.</p>}
            </div>
            {data && data.access.state !== "active" && <Notice tone="warning" title="A new date in the future makes this firm Active again straight away.">Staff the firm switched off on purpose stay switched off.</Notice>}

            {users.length > 0 ? (
              <fieldset className="space-y-2 rounded-md border border-gray-700 p-3">
                <legend className="px-1 text-sm font-medium text-white">Staff switched off when the plan last ended</legend>
                <p className="text-xs text-gray-400">The old system switched these people off. Nobody is switched back on unless you tick them.</p>
                <ul className="space-y-1">
                  {users.map((u) => (
                    <li key={u.id} className="flex items-center gap-2">
                      <Checkbox id={`re-${u.id}`} checked={!!picked[u.id]} onCheckedChange={(c) => setPicked((p) => ({ ...p, [u.id]: c === true }))} className="border-gray-400" />
                      <Label htmlFor={`re-${u.id}`} className="flex-1 text-sm text-gray-100"><span className="font-medium">{u.name}</span> <span className="text-gray-400">{u.role}{u.email ? `, ${u.email}` : ""}</span></Label>
                    </li>
                  ))}
                </ul>
              </fieldset>
            ) : <p className="text-xs text-gray-400">No staff are waiting to be switched back on. Renewing changes no user.</p>}

            <div className="space-y-1"><Label htmlFor="renew-note" className="text-white">Note (optional)</Label><Input id="renew-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Payment received, receipt SC-0412" className={INPUT} /></div>
          </div>
        )}
        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="outline" className={OUTLINE_BTN} onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button className={PRIMARY_BTN} disabled={saving || !dateOk || !data} onClick={submit}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save end date"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
