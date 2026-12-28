"use client";

// components/brand-warranty/shared.tsx
// What the Brand Warranty screens share: calls to the API, wording, and small controls.

import { useEffect, useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import type { AnswerView } from "@/lib/services/brandWarranty.service";

export const API = "/api/firm-admin/brand-warranty";
export const PRIMARY = "bg-red-600 hover:bg-red-700 text-white disabled:opacity-50";
export const OUTLINE = "border-gray-600 text-white hover:bg-gray-700 bg-transparent";
export const INPUT = "bg-gray-700 border-gray-600 text-white placeholder:text-gray-400";
export const SELECT = "h-10 w-full rounded-md border border-gray-600 bg-gray-700 px-3 text-sm text-white";

export type Result<T> = { ok: true; data: T } | { ok: false; message: string; code?: string };

export async function api<T>(path: string, method = "GET", body?: unknown): Promise<Result<T>> {
    const form = body instanceof FormData;
    try {
        const res = await fetch(`${API}${path}`, {
            method,
            cache: "no-store",
            headers: { Accept: "application/json", ...(body !== undefined && !form ? { "Content-Type": "application/json" } : {}) },
            body: body === undefined ? undefined : form ? body : JSON.stringify(body),
        });
        const payload = await res.json().catch(() => null);
        if (res.ok) return { ok: true, data: payload as T };
        return { ok: false, message: payload?.error || payload?.message || "Something went wrong. Please try again.", code: payload?.code };
    } catch {
        return { ok: false, message: "Could not reach the server. Check your connection and try again." };
    }
}

/** "2026-12-28" as 28 Dec 2026, the same on every computer. */
export function dayLabel(day: string | null | undefined): string {
    if (!day) return "-";
    return new Date(`${day.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;

export function monthsLabel(months: number): string {
    if (months === 0) return "No warranty";
    return months % 12 === 0 ? count(months / 12, "year") : count(months, "month");
}

const STATUS: Record<AnswerView["status"], { label: string; tone: string }> = {
    active: { label: "In warranty", tone: "border-green-600/50 text-green-400 bg-green-500/10" },
    extra: { label: "In warranty (extra months)", tone: "border-green-600/50 text-green-400 bg-green-500/10" },
    expired: { label: "Expired", tone: "border-red-600/50 text-red-300 bg-red-500/10" },
    none: { label: "No warranty", tone: "border-gray-600 text-gray-400 bg-gray-500/10" },
    blocked: { label: "Blocked", tone: "border-yellow-600/50 text-yellow-300 bg-yellow-500/10" },
};

export function StatusBadge({ status }: { status: AnswerView["status"] }) {
    return <Badge variant="outline" className={`whitespace-nowrap ${STATUS[status].tone}`}>{STATUS[status].label}</Badge>;
}

export function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: ReactNode }) {
    return (
        <div className="space-y-1.5">
            <Label htmlFor={id} className="text-gray-300">{label}</Label>
            {children}
            {hint && <p className="text-xs text-gray-400">{hint}</p>}
        </div>
    );
}

export function Problem({ children }: { children: ReactNode }) {
    return <p role="alert" className="rounded-md border border-red-600/50 bg-red-500/10 px-3 py-2 text-sm text-red-300">{children}</p>;
}

/** For something that cannot be undone: the first press asks, the second does it. */
export function ConfirmButton({ label, confirmLabel, onConfirm, disabled }: { label: string; confirmLabel: string; onConfirm: () => void; disabled?: boolean }) {
    const [asking, setAsking] = useState(false);
    useEffect(() => {
        if (!asking) return;
        const timer = setTimeout(() => setAsking(false), 5000);
        return () => clearTimeout(timer);
    }, [asking]);
    return (
        <Button
            type="button" variant="outline" size="sm" disabled={disabled}
            className={asking ? "border-red-500 text-red-200 hover:bg-red-900/40 bg-transparent" : OUTLINE}
            onClick={() => {
                setAsking(!asking);
                if (asking) onConfirm();
            }}
        >
            {asking ? confirmLabel : label}
        </Button>
    );
}
