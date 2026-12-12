"use client";
// Limit alerts: firms at 80% / 100% of a limit this period (US-007).

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { masterAdminApi } from "./api";
import { formatWhen, limitLabel } from "./logic";
import { EmptyBlock, ErrorBlock, LoadingBlock } from "./shared";
import { CARD, OUTLINE_BTN } from "./styles";
import { useLoad } from "./use-load";

export function LimitAlertsView({ onChanged }: { onChanged?: () => void }) {
  const { toast } = useToast();
  const { data, loading, error, reload } = useLoad(() => masterAdminApi.limitAlerts(false), "alerts");
  const [busy, setBusy] = useState(false);
  const items = data?.items ?? [];
  const unread = items.filter((i) => !i.read).length;

  async function readAll() {
    setBusy(true);
    try { await masterAdminApi.markAlertsRead(); reload(); onChanged?.(); }
    catch (e) { toast({ title: "Could not update", description: e instanceof Error ? e.message : undefined, variant: "destructive" }); }
    finally { setBusy(false); }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="text-xl font-semibold text-white">Limit alerts</h2><p className="text-sm text-gray-400">Firms that reached 80% or 100% of a limit. These are your upgrade conversations.</p></div>
        <Button variant="outline" className={OUTLINE_BTN} disabled={busy || unread === 0} onClick={readAll}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Mark all as read"}</Button>
      </div>
      {loading && !data ? <LoadingBlock rows={3} /> : error && !data ? <ErrorBlock message="Could not load limit alerts. Check your connection and try again." onRetry={reload} /> : items.length === 0 ? <EmptyBlock>No firm is near a limit.</EmptyBlock> : (
        <div className={`${CARD} rounded-md border overflow-x-auto`}>
          <Table>
            <TableHeader><TableRow className="border-gray-700 hover:bg-transparent">{["Firm", "Limit", "Reached", "When", "Status"].map((h) => <TableHead key={h} className="text-gray-300">{h}</TableHead>)}</TableRow></TableHeader>
            <TableBody>
              {items.map((a) => (
                <TableRow key={`${a.firmId}-${a.resource}-${a.threshold}-${a.at}`} className="border-gray-700 hover:bg-gray-700/40">
                  <TableCell className="font-medium text-white">{a.firmName}</TableCell>
                  <TableCell className="text-gray-200">{limitLabel(a.resource)}{a.period ? <span className="text-xs text-gray-400"> ({a.period})</span> : null}</TableCell>
                  <TableCell><Badge className={a.threshold >= 100 ? "bg-red-700 text-white" : "bg-yellow-700 text-white"}>{a.threshold}%</Badge></TableCell>
                  <TableCell className="whitespace-nowrap text-gray-300">{formatWhen(a.at)}</TableCell>
                  <TableCell className="text-gray-300">{a.read ? "Read" : <b className="text-white">New</b>}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
