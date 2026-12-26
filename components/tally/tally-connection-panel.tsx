"use client";

// components/tally/tally-connection-panel.tsx
// Tally connection (docs/TALLY_CONNECTOR.md): the connector's token and state, the companies open in Tally, and which of them
// are imported into Tally Billing. One panel for both editions: the owner's Administration on a single-firm install
// (`/api/owner/settings/tally/connection`) and the master admin's firm dialog in SaaS (`/api/master-admin/firms/:id/tally-connection`).
// GET gives the state; POST `{ action, key?, collection? }` changes it and answers with the new state.

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, Copy, Loader2, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ConnectionAction, ConnectionActionResult, TallyCompanyView, TallyConnectionView } from "@/lib/services/tallyConnector.service";
import { agoLabel, companyState, connectorLabel, connectorState, setupSteps, type Tone } from "./connection-logic";

const PRIMARY_BTN = "bg-red-600 hover:bg-red-700 text-white disabled:opacity-50";
const OUTLINE_BTN = "border-gray-600 text-white hover:bg-gray-700 bg-transparent";
const INPUT = "bg-gray-700 border-gray-600 text-white placeholder:text-gray-400";
const TONES: Record<Tone, string> = {
    ok: "border-green-600/50 text-green-400 bg-green-500/10",
    warn: "border-yellow-600/50 text-yellow-300 bg-yellow-500/10",
    bad: "border-red-600/50 text-red-300 bg-red-500/10",
    off: "border-gray-600 text-gray-400 bg-gray-500/10",
};
const REFRESH_EVERY_MS = 20_000;

type Load = { kind: "loading" } | { kind: "error"; message: string; setupNeeded: boolean } | { kind: "ready"; view: TallyConnectionView };

async function api<T>(endpoint: string, body?: unknown): Promise<{ ok: true; data: T } | { ok: false; message: string; code?: string }> {
    try {
        const res = await fetch(endpoint, {
            method: body === undefined ? "GET" : "POST",
            cache: "no-store",
            headers: body === undefined ? { Accept: "application/json" } : { Accept: "application/json", "Content-Type": "application/json" },
            body: body === undefined ? undefined : JSON.stringify(body),
        });
        const payload = await res.json().catch(() => null);
        if (res.ok) return { ok: true, data: payload as T };
        return { ok: false, message: payload?.error || "Something went wrong. Please try again.", code: payload?.code };
    } catch {
        return { ok: false, message: "Could not reach the server. Check your connection and try again." };
    }
}

/** A button for something that cannot be undone: the first press asks, the second does it. */
function ConfirmButton({ label, confirmLabel, onConfirm, disabled }: { label: string; confirmLabel: string; onConfirm: () => void; disabled?: boolean }) {
    const [asking, setAsking] = useState(false);
    useEffect(() => {
        if (!asking) return;
        const timer = setTimeout(() => setAsking(false), 5000);
        return () => clearTimeout(timer);
    }, [asking]);
    return (
        <Button
            type="button" variant="outline" size="sm" disabled={disabled}
            className={asking ? "border-red-500 text-red-200 hover:bg-red-900/40 bg-transparent" : OUTLINE_BTN}
            onClick={() => {
                if (!asking) return setAsking(true);
                setAsking(false);
                onConfirm();
            }}
        >
            {asking ? confirmLabel : label}
        </Button>
    );
}

export interface TallyConnectionPanelProps {
    endpoint: string;
    /** A company was chosen for import into this collection: the firm can now read it in Tally Billing. */
    onImported?: (collection: string) => void;
}

export function TallyConnectionPanel({ endpoint, onImported }: TallyConnectionPanelProps) {
    const [load, setLoad] = useState<Load>({ kind: "loading" });
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [token, setToken] = useState<string | null>(null);
    const [copied, setCopied] = useState(false);
    const [names, setNames] = useState<Record<string, string>>({});
    const busyRef = useRef(false);

    const refresh = useCallback(async (quiet = false) => {
        if (quiet && busyRef.current) return;
        const result = await api<TallyConnectionView>(endpoint);
        if (result.ok) setLoad({ kind: "ready", view: result.data });
        else if (!quiet) setLoad({ kind: "error", message: result.message, setupNeeded: result.code === "TALLY_SETUP_NEEDED" });
    }, [endpoint]);

    useEffect(() => {
        // Load on mount, then keep the state current while the panel is open (the connector checks in once a minute).
        // eslint-disable-next-line react-hooks/set-state-in-effect
        void refresh();
        const timer = setInterval(() => void refresh(true), REFRESH_EVERY_MS);
        return () => clearInterval(timer);
    }, [refresh]);

    const act = async (action: ConnectionAction, extra: { key?: string; collection?: string } = {}) => {
        const id = `${action}:${extra.key ?? ""}`;
        setBusy(id);
        busyRef.current = true;
        setError(null);
        const result = await api<ConnectionActionResult>(endpoint, { action, ...extra });
        busyRef.current = false;
        setBusy(null);
        if (!result.ok) return setError(result.message);
        setLoad({ kind: "ready", view: result.data.connection });
        if (action === "generate-token") setToken(result.data.token ?? null);
        if (action === "revoke-token") setToken(null);
        if (action === "import") {
            const collection = result.data.connection.companies.find((c) => c.key === extra.key)?.collection;
            if (collection) onImported?.(collection);
        }
    };

    const copyToken = async () => {
        if (!token) return;
        try {
            await navigator.clipboard.writeText(token);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch {
            setError("Could not copy. Select the token and copy it yourself.");
        }
    };

    if (load.kind === "loading") {
        return <p role="status" className="flex items-center gap-2 text-sm text-gray-400 py-4"><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Loading the Tally connection</p>;
    }
    if (load.kind === "error") {
        return (
            <Card className="bg-gray-800 border-gray-700">
                <CardContent className="flex flex-col sm:flex-row sm:items-center gap-3 py-5">
                    <AlertTriangle className="h-5 w-5 text-yellow-400 shrink-0" aria-hidden />
                    <p role="alert" className="text-sm text-gray-200 flex-1">
                        {load.setupNeeded ? "The Tally database is not set up on this server yet, so a connector has nowhere to put its bills." : load.message}
                    </p>
                    <Button variant="outline" size="sm" className={OUTLINE_BTN} onClick={() => { setLoad({ kind: "loading" }); void refresh(); }}>Try again</Button>
                </CardContent>
            </Card>
        );
    }

    const { view } = load;
    const state = connectorState(view);
    const origin = typeof window === "undefined" ? "" : window.location.origin;

    return (
        <div className="space-y-4" data-testid="tally-connection">
            <Card className="bg-gray-800 border-gray-700">
                <CardContent className="pt-5 space-y-4">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                        <Badge variant="outline" className={TONES[state.tone]}>{state.label}</Badge>
                        {view.lastSeenAt && <span className="text-sm text-gray-300">{connectorLabel(view)}</span>}
                        {view.configured && <span className="text-sm text-gray-400">Last heard from: {agoLabel(view.lastSeenAt)}</span>}
                        <span className="flex-1" />
                        {view.configured && view.companies.some((c) => c.imported) && (
                            <Button size="sm" variant="outline" className={OUTLINE_BTN} disabled={busy !== null || view.syncRequested} onClick={() => act("sync")}>
                                <RefreshCw className={`h-4 w-4 mr-2 ${view.syncRequested ? "animate-spin" : ""}`} aria-hidden />
                                {view.syncRequested ? "Sync asked for" : "Sync now"}
                            </Button>
                        )}
                    </div>

                    {view.tallyProblem && (
                        <p role="alert" className="flex items-start gap-2 text-sm text-yellow-200">
                            <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden />{view.tallyProblem}
                        </p>
                    )}
                    {state.tone === "bad" && (
                        <p role="alert" className="text-sm text-red-200">The connector has not checked in for a while. Is the Tally PC switched on, and the connector running on it? Bills show as they were at the last sync.</p>
                    )}

                    {!view.configured ? (
                        <div className="space-y-3">
                            <p className="text-sm text-gray-300">
                                The Tally Connector is a small program on the PC where TallyPrime runs. It only reads Tally, and sends your sales bills here over HTTPS, so
                                Tally Billing stays current by itself. Start by making a token for it.
                            </p>
                            <Button className={PRIMARY_BTN} disabled={busy !== null} onClick={() => act("generate-token")}>
                                {busy === "generate-token:" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : "Generate connector token"}
                            </Button>
                        </div>
                    ) : (
                        <div className="flex flex-wrap items-center gap-2 text-sm text-gray-300">
                            <span>Token ending <span className="font-mono text-white">{view.tokenHint}</span>{view.tokenCreatedAt ? `, made ${agoLabel(view.tokenCreatedAt)}` : ""}</span>
                            <span className="flex-1" />
                            <ConfirmButton label="New token" confirmLabel="Replace the token? The old one stops working" disabled={busy !== null} onConfirm={() => act("generate-token")} />
                            <ConfirmButton label="Disconnect" confirmLabel="Disconnect the connector?" disabled={busy !== null} onConfirm={() => act("revoke-token")} />
                        </div>
                    )}

                    {token && (
                        <div className="rounded-md border border-yellow-600/50 bg-yellow-500/5 p-3 space-y-3">
                            <p className="text-sm text-yellow-100 font-medium">Copy this token now. It is shown only this once.</p>
                            <div className="flex gap-2">
                                <Input readOnly value={token} aria-label="Connector token" className={`${INPUT} font-mono text-xs`} onFocus={(e) => e.currentTarget.select()} />
                                <Button type="button" variant="outline" className={OUTLINE_BTN} onClick={copyToken}>
                                    {copied ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
                                    <span className="ml-2">{copied ? "Copied" : "Copy"}</span>
                                </Button>
                            </div>
                            <ol className="list-decimal pl-5 space-y-1 text-sm text-gray-300">
                                {setupSteps(origin).map((step) => <li key={step}>{step}</li>)}
                            </ol>
                        </div>
                    )}

                    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
                </CardContent>
            </Card>

            {view.configured && (
                <Card className="bg-gray-800 border-gray-700">
                    <CardContent className="p-0">
                        {view.companies.length === 0 ? (
                            <p className="text-sm text-gray-400 text-center py-8 px-4">
                                No Tally company has been reported yet. Once the connector is set up on the Tally PC, the companies open in Tally are listed here within a minute.
                            </p>
                        ) : (
                            <Table>
                                <TableHeader>
                                    <TableRow className="hover:bg-transparent border-gray-700">
                                        <TableHead className="text-white">Tally company</TableHead>
                                        <TableHead className="text-white">Status</TableHead>
                                        <TableHead className="text-white text-right">Sales bills</TableHead>
                                        <TableHead className="text-white">Last sync</TableHead>
                                        <TableHead className="text-white">Kept in</TableHead>
                                        <TableHead className="text-white text-right">Actions</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {view.companies.map((company) => (
                                        <CompanyRows
                                            key={company.key} company={company} busy={busy} collections={view.collections}
                                            name={names[company.key] ?? company.suggestedCollection}
                                            onName={(value) => setNames((n) => ({ ...n, [company.key]: value }))}
                                            act={act}
                                        />
                                    ))}
                                </TableBody>
                            </Table>
                        )}
                    </CardContent>
                </Card>
            )}

            {view.runs.length > 0 && (
                <details className="rounded-md border border-gray-700 bg-gray-800 px-4 py-3">
                    <summary className="cursor-pointer text-sm text-gray-200">Recent syncs</summary>
                    <ul className="mt-3 space-y-1.5 text-sm text-gray-300">
                        {view.runs.map((run, index) => (
                            <li key={`${run.startedAt}-${index}`} className="flex flex-wrap gap-x-3">
                                <span className="text-gray-400 w-24 shrink-0">{agoLabel(run.startedAt)}</span>
                                <span className="text-white">{run.company}</span>
                                <span>{run.status === "failed" ? "failed" : run.status === "running" ? "running" : run.full ? "full refresh" : "changes"}</span>
                                {run.status !== "failed" && <span className="text-gray-400">{run.kept} bill{run.kept === 1 ? "" : "s"} written{run.deleted ? `, ${run.deleted} marked deleted` : ""}</span>}
                                {(run.error || run.note) && <span className={run.error ? "text-red-300" : "text-yellow-200"}>{run.error || run.note}</span>}
                            </li>
                        ))}
                    </ul>
                </details>
            )}
        </div>
    );
}

function CompanyRows({ company, busy, collections, name, onName, act }: {
    company: TallyCompanyView;
    busy: string | null;
    collections: string[];
    name: string;
    onName: (value: string) => void;
    act: (action: ConnectionAction, extra?: { key?: string; collection?: string }) => void;
}) {
    const state = companyState(company);
    const working = (action: ConnectionAction) => busy === `${action}:${company.key}`;
    const listId = `tally-collections-${company.key.replace(/[^a-z0-9]+/gi, "-")}`;
    return (
        <>
            <TableRow className="hover:bg-gray-700/40 border-gray-700 align-top">
                <TableCell className="text-gray-200">
                    <div className="font-medium text-white">{company.firm}</div>
                    <div className="text-xs text-gray-400">
                        {[company.year, company.olderYear ? "older year" : "", company.open ? "" : "not open in Tally"].filter(Boolean).join(" · ") || company.name}
                    </div>
                </TableCell>
                <TableCell><Badge variant="outline" className={`${TONES[state.tone]} whitespace-nowrap`}>{state.label}</Badge></TableCell>
                <TableCell className="text-right text-gray-200 tabular-nums">{company.imported || company.vouchers ? company.vouchers.toLocaleString("en-IN") : ""}</TableCell>
                <TableCell className="text-gray-300 whitespace-nowrap">{company.imported ? agoLabel(company.lastSyncAt) : ""}</TableCell>
                <TableCell>
                    {company.imported || company.collection ? (
                        <span className="font-mono text-sm text-gray-200">{company.collection}</span>
                    ) : (
                        <>
                            <Input
                                value={name} onChange={(e) => onName(e.target.value)} list={listId} aria-label={`Collection for ${company.name}`}
                                className={`${INPUT} h-8 w-44 font-mono text-xs`} spellCheck={false}
                            />
                            <datalist id={listId}>{collections.map((c) => <option key={c} value={c} />)}</datalist>
                        </>
                    )}
                </TableCell>
                <TableCell>
                    <div className="flex flex-wrap justify-end gap-2">
                        {!company.imported ? (
                            <Button size="sm" className={PRIMARY_BTN} disabled={busy !== null} onClick={() => act("import", { key: company.key, collection: company.collection || name })}>
                                {working("import") ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : "Import"}
                            </Button>
                        ) : (
                            <>
                                <Button size="sm" variant="outline" className={OUTLINE_BTN} disabled={busy !== null} onClick={() => act("refresh", { key: company.key })} title="Read every bill of this company again from Tally">
                                    {working("refresh") ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : "Read again"}
                                </Button>
                                <Button size="sm" variant="outline" className={OUTLINE_BTN} disabled={busy !== null} onClick={() => act("stop", { key: company.key })}>Stop</Button>
                            </>
                        )}
                        {(company.vouchers > 0 || (!company.imported && company.collection)) && (
                            <ConfirmButton label="Remove data" confirmLabel={`Remove ${company.vouchers.toLocaleString("en-IN")} bills?`} disabled={busy !== null} onConfirm={() => act("remove-data", { key: company.key })} />
                        )}
                    </div>
                </TableCell>
            </TableRow>
            {company.lastError && (
                <TableRow className="hover:bg-transparent border-gray-700">
                    <TableCell colSpan={6} className="text-sm text-red-300 pt-0">{company.lastError}</TableCell>
                </TableRow>
            )}
            {company.staleOldBills > 0 && (
                <TableRow className="hover:bg-transparent border-gray-700">
                    <TableCell colSpan={6} className="pt-0">
                        <div className="flex flex-wrap items-center gap-3 text-sm text-yellow-100">
                            <span>
                                {company.staleOldBills.toLocaleString("en-IN")} bill{company.staleOldBills === 1 ? "" : "s"} imported earlier from an XML export {company.staleOldBills === 1 ? "is" : "are"} no
                                longer in Tally for these dates (deleted or renumbered there). They still show in search.
                            </span>
                            <ConfirmButton label="Remove them" confirmLabel="Remove these old bills?" disabled={busy !== null} onConfirm={() => act("remove-old-bills", { key: company.key })} />
                        </div>
                    </TableCell>
                </TableRow>
            )}
        </>
    );
}
