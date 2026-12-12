"use client";

// components/owner/connect-mobile.tsx
// "Connect the mobile app": QR (rendered here from the returned text), server address and, on single-firm only, the company code.
// GET /api/firm-admin/connect-qr (docs/API.md L4). 503 PUBLIC_URL_MISSING gets an owner-facing message.

import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { isSingleFirm } from "@/lib/edition";
import { Smartphone } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ownerRequest, toLoadState, type LoadState, type OwnerResult } from "./api";
import { PanelError, PanelLoading, PanelUnavailable } from "./panel-states";

export interface ConnectQr { qrText: string; origin?: string; directoryCode: string | null }

export const PUBLIC_URL_MISSING_MESSAGE =
    "Set the public web address for this server. It is set during install (the public address in the install settings). Until then the mobile app cannot find this server, so no QR code can be shown.";

/** Maps the endpoint result to a panel state, with the owner-facing text for PUBLIC_URL_MISSING. */
export function connectLoadState(r: OwnerResult<ConnectQr>): LoadState<ConnectQr> {
    if (!r.ok && r.code === "PUBLIC_URL_MISSING") return { kind: "error", message: PUBLIC_URL_MISSING_MESSAGE };
    return toLoadState(r);
}

/** Origin shown under the QR: the returned `origin`, else taken from the QR text. */
export function connectOrigin(d: ConnectQr): string {
    if (d.origin) return d.origin;
    try { return new URL(d.qrText).origin; } catch { return ""; }
}

export function ConnectMobileView({ state, qrImage, onRetry }: { state: LoadState<ConnectQr>; qrImage?: string | null; onRetry?: () => void }) {
    return (
        <Card className="bg-gray-800 border-gray-700 text-white" data-testid="connect-mobile">
            <CardHeader>
                <CardTitle id="connect-mobile-title" className="flex items-center gap-2 text-xl"><Smartphone className="h-5 w-5" aria-hidden="true" />Connect the mobile app</CardTitle>
                <CardDescription className="text-gray-400">Staff open the SmartCare app, choose to connect to a company, and scan this code.</CardDescription>
            </CardHeader>
            <CardContent>
                {state.kind === "loading" && <PanelLoading label="Loading the connect code" />}
                {state.kind === "error" && <PanelError message={state.message} onRetry={onRetry} />}
                {state.kind === "unavailable" && <PanelUnavailable title="Mobile connect is not available yet" />}
                {state.kind === "ready" && (
                    <div className="flex flex-col sm:flex-row gap-6 items-start">
                        <div className="rounded-md bg-white p-3 shrink-0" style={{ width: 232, height: 232 }}>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            {qrImage ? <img src={qrImage} width={208} height={208} alt="QR code to connect the SmartCare app to this server" /> : <span className="sr-only">Preparing the QR code</span>}
                        </div>
                        <dl className="space-y-3 text-sm">
                            <div><dt className="text-gray-400">Server address</dt><dd className="font-mono break-all">{connectOrigin(state.data)}</dd></div>
                            {state.data.directoryCode && (
                                <div><dt className="text-gray-400">Company code</dt><dd className="font-mono text-lg tracking-widest" data-testid="company-code">{state.data.directoryCode}</dd></div>
                            )}
                            <p className="text-gray-300">{state.data.directoryCode ? "No camera? In the app, enter the company code, or the server address." : "No camera? In the app, enter the server address."}</p>
                        </dl>
                    </div>
                )}
            </CardContent>
        </Card>
    );
}

/** Single-firm only: smarttcare.com (SaaS) shows no card. */
export function ConnectMobile() {
    return isSingleFirm() ? <ConnectMobileLoader /> : null;
}

function ConnectMobileLoader() {
    const [tick, setTick] = useState(0);
    const [res, setRes] = useState<{ tick: number; state: LoadState<ConnectQr> } | null>(null);
    const [img, setImg] = useState<{ text: string; url: string } | null>(null);

    useEffect(() => {
        let cancelled = false;
        ownerRequest<ConnectQr>("GET", "/api/firm-admin/connect-qr").then((r) => { if (!cancelled) setRes({ tick, state: connectLoadState(r) }); });
        return () => { cancelled = true; };
    }, [tick]);

    const state: LoadState<ConnectQr> = res?.tick === tick ? res.state : { kind: "loading" };
    const text = state.kind === "ready" ? state.data.qrText : null;
    useEffect(() => {
        if (!text) return;
        let cancelled = false;
        QRCode.toDataURL(text, { errorCorrectionLevel: "M", margin: 0, width: 416 }).then((url) => { if (!cancelled) setImg({ text, url }); }).catch(() => undefined);
        return () => { cancelled = true; };
    }, [text]);

    return <ConnectMobileView state={state} qrImage={img && img.text === text ? img.url : null} onRetry={() => setTick((t) => t + 1)} />;
}
