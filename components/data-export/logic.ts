// components/data-export/logic.ts
// Pure helpers for the export panel.

import { isFirmAdminRole } from "@/lib/auth/roles";
import type { DataExport } from "./api";

/** Owner and firm admin, in both editions. Nothing else (employees and customers never see it). */
export function canExportData(role: string | null | undefined): boolean {
    return isFirmAdminRole(role);
}

export const POLL_MS = 3000;

/** The export still being built (only one can run per firm), if any. */
export function activeExport(list: DataExport[]): DataExport | null {
    return list.find((e) => e.status === "queued" || e.status === "running") ?? null;
}

export function formatBytes(bytes: number | undefined): string {
    if (bytes === undefined) return "";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
    return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

/** "Link works until 18 Dec 2026", "Link expires in 3 days", or "Link expired". */
export function expiryLabel(expiresAt: string | undefined, now: Date = new Date()): string {
    if (!expiresAt) return "";
    const end = new Date(expiresAt);
    if (Number.isNaN(end.getTime())) return "";
    if (end.getTime() <= now.getTime()) return "Link expired";
    const days = Math.ceil((end.getTime() - now.getTime()) / 86_400_000);
    return days <= 1 ? "Link expires within a day" : `Link expires in ${days} days`;
}

export function isExpired(e: DataExport, now: Date = new Date()): boolean {
    return !!e.expiresAt && new Date(e.expiresAt).getTime() <= now.getTime();
}

export function statusText(e: DataExport): string {
    switch (e.status) {
        case "queued": return "Waiting to start";
        case "running": return "Building your export";
        case "ready": return "Ready";
        case "failed": return "Failed";
    }
}

export function totalRecords(counts: Record<string, number> | undefined): number {
    return counts ? Object.values(counts).reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0) : 0;
}
