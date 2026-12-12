"use client";
// Service centers never expire, but the old system switched every user off when a service center passed its end date.
// The master admin switches chosen people back on here: PUT /api/master-admin/service-centers/[id]/users.
// Nobody is pre-ticked: some people were switched off on purpose. DECISIONS D5 (no automatic re-enabling).

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { masterAdminApi } from "./api";
import { reactivationIds } from "./logic";
import { EmptyBlock, ErrorBlock, LoadingBlock } from "./shared";
import { DIALOG, INPUT, OUTLINE_BTN, PRIMARY_BTN } from "./styles";
import { useLoad } from "./use-load";

interface Props {
  serviceCenter: { id: string; name: string };
  onClose: () => void;
  onChanged: () => void;
}

export function ServiceCenterUsersDialog({ serviceCenter, onClose, onChanged }: Props) {
  const { toast } = useToast();
  const { data: users, loading, error, reload } = useLoad(() => masterAdminApi.listServiceCenterUsers(serviceCenter.id), serviceCenter.id);
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  const ids = reactivationIds(picked, (users ?? []).map((u) => u.id));

  async function submit() {
    setSaving(true);
    try {
      const res = await masterAdminApi.reactivateServiceCenterUsers(serviceCenter.id, { reactivateUserIds: ids, note: note.trim() || undefined });
      if (res.reactivated === 0) toast({ title: "Nothing to change", description: "Those people were already switched on. Nobody was changed." });
      else toast({ title: "Saved", description: `${res.reactivated} ${res.reactivated === 1 ? "person" : "people"} switched back on. Nobody else was changed.` });
      onChanged();
      onClose();
    } catch (e) {
      toast({ title: "Could not save. Nobody was changed.", description: e instanceof Error ? e.message : undefined, variant: "destructive" });
    } finally { setSaving(false); }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className={`${DIALOG} w-[calc(100vw-1rem)] max-w-lg max-h-[90vh] overflow-y-auto`}>
        <DialogHeader className="min-w-0">
          <DialogTitle className="break-words">Switched-off staff</DialogTitle>
          <DialogDescription className="break-words text-gray-300">{serviceCenter.name}. The old system switched everyone off when the end date passed. Tick only the people who should work again.</DialogDescription>
        </DialogHeader>
        {loading && !users ? <LoadingBlock rows={3} /> : error && !users ? <ErrorBlock message="Could not load the staff. Nobody was changed." onRetry={reload} /> : users && users.length === 0 ? (
          <EmptyBlock>Nobody is switched off at this service center.</EmptyBlock>
        ) : (
          <div className="min-w-0 space-y-4">
            <fieldset className="min-w-0 space-y-2 rounded-md border border-gray-700 p-3">
              <legend className="px-1 text-sm font-medium text-white">People who are switched off</legend>
              <p className="text-xs text-gray-400">Nobody is ticked. Some people may have been switched off on purpose. The end date and plan do not change.</p>
              <ul className="space-y-1">
                {(users ?? []).map((u) => (
                  <li key={u.id} className="flex min-w-0 items-start gap-3 py-1">
                    <Checkbox id={`scu-${u.id}`} checked={!!picked[u.id]} onCheckedChange={(c) => setPicked((p) => ({ ...p, [u.id]: c === true }))} className="mt-0.5 h-5 w-5 shrink-0 border-gray-400" />
                    <Label htmlFor={`scu-${u.id}`} className="min-w-0 flex-1 text-sm text-gray-100 [overflow-wrap:anywhere]">
                      <span className="font-medium">{u.name}</span>
                      <span className="block text-gray-400 [overflow-wrap:anywhere]">{[u.email, u.phone].filter(Boolean).join(", ")}</span>
                    </Label>
                  </li>
                ))}
              </ul>
            </fieldset>
            <div className="space-y-1">
              <Label htmlFor="scu-note" className="text-white">Note (optional)</Label>
              <Input id="scu-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Owner asked by phone" className={INPUT} />
            </div>
          </div>
        )}
        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="outline" className={OUTLINE_BTN} onClick={onClose}>Cancel</Button>
          {users && users.length > 0 && (
            <Button className={PRIMARY_BTN} disabled={saving || ids.length === 0} onClick={submit}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : ids.length === 0 ? "Switch on" : `Switch on ${ids.length} ${ids.length === 1 ? "person" : "people"}`}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
