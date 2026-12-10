"use client";
// Global audit log: filters by firm, date and person; CSV export; read-only (US-011, DECISIONS 2026-12-11).

import { useEffect, useMemo, useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { masterAdminApi, downloadText } from "./api";
import { actorName, auditActionLabel, describeAuditChange, formatWhen } from "./logic";
import { EmptyBlock, ErrorBlock, LoadingBlock } from "./shared";
import { CARD, INPUT, OUTLINE_BTN } from "./styles";
import type { AuditEntry, AuditQuery, FirmSummary } from "./types";

const ALL = "__all";

export function AuditView({ firms }: { firms: Pick<FirmSummary, "id" | "name">[] }) {
  const { toast } = useToast();
  const [firmId, setFirmId] = useState(ALL);
  const [actorId, setActorId] = useState(ALL);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [items, setItems] = useState<AuditEntry[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [actors, setActors] = useState<Map<string, string>>(new Map());
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const query = useMemo<AuditQuery>(() => ({
    firmId: firmId === ALL ? undefined : firmId, actorId: actorId === ALL ? undefined : actorId, from: from || undefined, to: to || undefined,
  }), [firmId, actorId, from, to]);
  const badRange = !!from && !!to && from > to;

  const load = (append: boolean, c?: string | null) => {
    if (badRange) return;
    if (append) setMore(true); else setLoading(true);
    setError(null);
    masterAdminApi.audit({ ...query, limit: 50, cursor: c ?? undefined })
      .then((r) => {
        setItems((prev) => (append ? [...prev, ...r.items] : r.items));
        setCursor(r.nextCursor);
        setActors((prev) => { const m = new Map(prev); r.items.forEach((e) => { if (e.actor.id) m.set(e.actor.id, e.actor.name); }); return m; });
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Something went wrong."))
      .finally(() => { setLoading(false); setMore(false); });
  };
  // Reload from the first page whenever a filter changes.
  // eslint-disable-next-line react-hooks/set-state-in-effect, react-hooks/exhaustive-deps
  useEffect(() => { load(false); }, [query]);

  async function exportCsv() {
    setExporting(true);
    try { downloadText("audit-log.csv", await masterAdminApi.auditCsv(query)); }
    catch (e) { toast({ title: "Could not export", description: e instanceof Error ? e.message : undefined, variant: "destructive" }); }
    finally { setExporting(false); }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="text-xl font-semibold text-white">Audit log</h2><p className="text-sm text-gray-400">Every plan, feature, limit and end-date change. Read-only. Kept for 2 years.</p></div>
        <Button variant="outline" className={OUTLINE_BTN} onClick={exportCsv} disabled={exporting || badRange}>{exporting ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Download className="h-4 w-4 mr-2" />}Export CSV</Button>
      </div>

      <form className={`${CARD} grid gap-3 rounded-md border p-4 sm:grid-cols-2 lg:grid-cols-4`} onSubmit={(e) => e.preventDefault()} aria-label="Filters">
        <div className="space-y-1"><Label htmlFor="af-firm" className="text-white">Firm</Label>
          <Select value={firmId} onValueChange={setFirmId}><SelectTrigger id="af-firm" className={INPUT}><SelectValue /></SelectTrigger>
            <SelectContent className="bg-gray-800 border-gray-600 text-white"><SelectItem value={ALL}>All firms</SelectItem>{firms.map((f) => <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>)}</SelectContent></Select></div>
        <div className="space-y-1"><Label htmlFor="af-who" className="text-white">Person</Label>
          <Select value={actorId} onValueChange={setActorId}><SelectTrigger id="af-who" className={INPUT}><SelectValue /></SelectTrigger>
            <SelectContent className="bg-gray-800 border-gray-600 text-white"><SelectItem value={ALL}>Everyone</SelectItem>{[...actors].map(([id, name]) => <SelectItem key={id} value={id}>{name}</SelectItem>)}</SelectContent></Select></div>
        <div className="space-y-1"><Label htmlFor="af-from" className="text-white">From</Label><Input id="af-from" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className={INPUT} /></div>
        <div className="space-y-1"><Label htmlFor="af-to" className="text-white">To</Label><Input id="af-to" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className={INPUT} /></div>
        {badRange && <p role="alert" className="text-sm text-red-400 sm:col-span-2 lg:col-span-4">The start date is after the end date.</p>}
      </form>

      {loading ? <LoadingBlock /> : error ? <ErrorBlock message="Could not load the audit log. Check your connection and try again." onRetry={() => load(false)} /> : items.length === 0 ? <EmptyBlock>No changes match these filters.</EmptyBlock> : (
        <div className={`${CARD} rounded-md border overflow-x-auto`}>
          <Table>
            <TableHeader><TableRow className="border-gray-700 hover:bg-transparent">{["When", "Firm", "Who", "What changed", "Note"].map((h) => <TableHead key={h} className="text-gray-300">{h}</TableHead>)}</TableRow></TableHeader>
            <TableBody>
              {items.map((e) => (
                <TableRow key={e.id} className="border-gray-700 hover:bg-gray-700/40">
                  <TableCell className="whitespace-nowrap text-gray-300">{formatWhen(e.at)}</TableCell>
                  <TableCell className="text-gray-200">{e.firmName ?? "Platform"}</TableCell>
                  <TableCell className="text-gray-300">{actorName(e.actor)}</TableCell>
                  <TableCell><div className="text-white">{describeAuditChange(e)}</div><div className="text-xs text-gray-400">{auditActionLabel(e.action)}</div></TableCell>
                  <TableCell className="text-gray-400">{e.note}{e.internalNote && <div className="text-xs text-gray-500">Internal: {e.internalNote}</div>}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {cursor && !loading && <div className="text-center"><Button variant="outline" className={OUTLINE_BTN} disabled={more} onClick={() => load(true, cursor)}>{more ? <Loader2 className="h-4 w-4 animate-spin" /> : "Load more"}</Button></div>}
    </div>
  );
}
