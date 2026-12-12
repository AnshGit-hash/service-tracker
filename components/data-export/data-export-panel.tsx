"use client";

// components/data-export/data-export-panel.tsx
// "Export all my data": starts a full export (Excel/CSV plus files, one zip), shows progress while it builds, then the download
// link with its expiry. One export runs per firm at a time. Works for read-only firms: it is a read, so it is never disabled by
// the plan state. Owner and firm admin only; both editions.

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Download, Loader2, PackageOpen } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { listExports, startExport, type DataExport } from "./api";
import { activeExport, canExportData, expiryLabel, formatBytes, isExpired, POLL_MS, statusText, totalRecords } from "./logic";

type Load = { kind: "loading" } | { kind: "unavailable" } | { kind: "error"; message: string } | { kind: "ready"; items: DataExport[] };

export function DataExportPanel() {
    const { user } = useAuth();
    const allowed = canExportData(user?.role);
    const [load, setLoad] = useState<Load>({ kind: "loading" });
    const [starting, setStarting] = useState(false);
    const [startError, setStartError] = useState<string | null>(null);
    const alive = useRef(true);

    const refresh = useCallback(async () => {
        const r = await listExports();
        if (!alive.current) return;
        setLoad(r.ok ? { kind: "ready", items: r.data } : r.unavailable ? { kind: "unavailable" } : { kind: "error", message: r.message });
    }, []);

    useEffect(() => {
        alive.current = true;
        if (allowed) void refresh();
        return () => { alive.current = false; };
    }, [allowed, refresh]);

    const running = load.kind === "ready" ? activeExport(load.items) : null;
    useEffect(() => {
        if (!running) return;
        const t = setInterval(() => void refresh(), POLL_MS);
        return () => clearInterval(t);
    }, [running, refresh]);

    const start = async () => {
        setStarting(true);
        setStartError(null);
        const r = await startExport();
        setStarting(false);
        if (!r.ok) {
            if (r.unavailable) setLoad({ kind: "unavailable" });
            else if (r.conflict) await refresh(); // one is already running: show it
            else setStartError(r.message);
            return;
        }
        await refresh();
    };

    if (!allowed) return null;
    const items = load.kind === "ready" ? load.items : [];
    const latestReady = items.find((e) => e.status === "ready" && !isExpired(e));

    return (
        <section aria-labelledby="export-title" className="space-y-4" data-testid="data-export">
            <div>
                <h2 id="export-title" className="text-xl font-semibold text-white">Export all my data</h2>
                <p className="text-sm text-gray-400">A full copy of your firm&apos;s records and files in one download. It can take a few minutes. Download links work for 7 days.</p>
            </div>

            {load.kind === "loading" && <div role="status" aria-label="Loading exports" className="h-10 rounded-md bg-gray-800 animate-pulse" />}
            {load.kind === "unavailable" && (
                <Card className="bg-gray-800 border-gray-700" data-testid="export-unavailable"><CardContent className="py-6 text-sm text-gray-300"><p className="text-white font-medium">Data export is not available yet</p><p>Coming in this release.</p></CardContent></Card>
            )}
            {load.kind === "error" && (
                <Card className="bg-gray-800 border-red-600/50"><CardContent className="flex items-center gap-3 py-6"><AlertTriangle className="h-5 w-5 text-red-400" aria-hidden="true" /><p role="alert" className="text-sm text-red-200 flex-1">{load.message}</p><Button variant="outline" size="sm" onClick={() => void refresh()} className="border-gray-600 text-white hover:bg-gray-700 bg-transparent">Try again</Button></CardContent></Card>
            )}

            {load.kind === "ready" && (
                <Card className="bg-gray-800 border-gray-700">
                    <CardContent className="py-6 space-y-4">
                        <div className="flex flex-wrap items-center gap-3">
                            <Button onClick={start} disabled={starting || !!running} className="bg-red-600 hover:bg-red-700 text-white disabled:opacity-50">
                                {starting || running ? <Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden="true" /> : <PackageOpen className="h-4 w-4 mr-2" aria-hidden="true" />}
                                {running ? "Export in progress" : "Start full export"}
                            </Button>
                            {latestReady?.downloadUrl && !running && (
                                <Button asChild variant="outline" className="border-gray-600 text-white hover:bg-gray-700 bg-transparent"><a href={latestReady.downloadUrl} download><Download className="h-4 w-4 mr-2" aria-hidden="true" />Download latest</a></Button>
                            )}
                        </div>
                        {startError && <p role="alert" className="text-sm text-red-400">{startError}</p>}
                        {running && (
                            <div role="status" aria-live="polite" className="space-y-2" data-testid="export-progress">
                                <p className="text-sm text-white">{statusText(running)}. You can leave this page open or come back later.</p>
                                <div className="h-2 w-full overflow-hidden rounded bg-gray-700" aria-hidden="true"><div className="h-full w-1/3 animate-pulse rounded bg-red-600" /></div>
                            </div>
                        )}
                        {items.length === 0 ? (
                            <p className="text-sm text-gray-400">No exports yet.</p>
                        ) : (
                            <ul className="divide-y divide-gray-700" aria-label="Your exports">
                                {items.slice(0, 5).map((e) => <ExportRow key={e.id} item={e} />)}
                            </ul>
                        )}
                    </CardContent>
                </Card>
            )}
        </section>
    );
}

function ExportRow({ item }: { item: DataExport }) {
    const expired = isExpired(item);
    const records = totalRecords(item.counts);
    return (
        <li className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
            <div className="space-y-1">
                <div className="flex items-center gap-2">
                    <Badge variant="outline" className={item.status === "ready" && !expired ? "border-green-600/50 text-green-400" : item.status === "failed" ? "border-red-600/50 text-red-400" : "border-gray-600 text-gray-300"}>{expired && item.status === "ready" ? "Expired" : statusText(item)}</Badge>
                    {item.createdAt && <span className="text-gray-400">{new Date(item.createdAt).toLocaleString()}</span>}
                </div>
                {item.status === "ready" && !expired && <p className="text-gray-400">{[formatBytes(item.bytes), records ? `${records} records` : "", expiryLabel(item.expiresAt)].filter(Boolean).join(" - ")}</p>}
                {item.status === "failed" && <p className="text-red-300">{item.error || "The export did not finish. Start it again."}</p>}
            </div>
            {item.status === "ready" && !expired && item.downloadUrl && (
                <Button asChild size="sm" className="bg-red-600 hover:bg-red-700 text-white"><a href={item.downloadUrl} download>Download</a></Button>
            )}
        </li>
    );
}
