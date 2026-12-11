// components/data-export/api.ts
// The one client module for the full data export (PLAN T-179, PRD Q11). Every call lives here.
//   POST /api/firm-admin/exports            start an export        -> 202 { id, status } | 409 one is already running
//   GET  /api/firm-admin/exports            this firm's exports    -> { exports: [{ id, status, bytes?, downloadUrl?, expiresAt?, counts?, createdAt? }] } (latest 10; a bare array is tolerated)
//   GET  /api/firm-admin/exports/[id]       one export (same shape; used if the list is not there)
// Statuses: queued | running | ready | failed. Links expire after 7 days. Allowed for owner and firm admin, in both editions,
// including read-only firms. A 404/405/501 means the server does not have it yet ("Coming in this release").

export type ExportStatus = "queued" | "running" | "ready" | "failed";

export interface DataExport {
    id: string;
    status: ExportStatus;
    bytes?: number;
    downloadUrl?: string;
    expiresAt?: string;
    createdAt?: string;
    counts?: Record<string, number>;
    error?: string;
}

export type ExportCall<T> =
    | { ok: true; data: T }
    | { ok: false; unavailable: boolean; conflict?: boolean; message: string };

const BASE = "/api/firm-admin/exports";
const STATUSES: ExportStatus[] = ["queued", "running", "ready", "failed"];

/** Accepts one export, an array, or `{ exports | items: [...] }`; drops anything without an id and status. Newest first. */
export function normalizeExports(body: unknown): DataExport[] {
    const raw = Array.isArray(body) ? body : body && typeof body === "object" ? ((body as { exports?: unknown; items?: unknown }).exports ?? (body as { items?: unknown }).items ?? [body]) : [];
    const list = (Array.isArray(raw) ? raw : [raw]).filter((e): e is Record<string, unknown> => !!e && typeof e === "object");
    const out: DataExport[] = [];
    for (const e of list) {
        const id = e.id ?? e._id;
        if (typeof id !== "string" || !STATUSES.includes(e.status as ExportStatus)) continue;
        out.push({
            id, status: e.status as ExportStatus,
            bytes: typeof e.bytes === "number" ? e.bytes : undefined,
            downloadUrl: typeof e.downloadUrl === "string" ? e.downloadUrl : undefined,
            expiresAt: typeof e.expiresAt === "string" ? e.expiresAt : undefined,
            createdAt: typeof e.createdAt === "string" ? e.createdAt : undefined,
            counts: e.counts && typeof e.counts === "object" ? (e.counts as Record<string, number>) : undefined,
            error: typeof e.error === "string" ? e.error : undefined,
        });
    }
    return out.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
}

async function call(method: "GET" | "POST", path: string, fetchFn: typeof fetch): Promise<ExportCall<unknown>> {
    let res: Response;
    try {
        res = await fetchFn(path, { method, cache: "no-store", headers: { Accept: "application/json" } });
    } catch {
        return { ok: false, unavailable: false, message: "Could not reach the server. Check your connection and try again." };
    }
    let body: unknown = null;
    try { body = await res.json(); } catch { /* empty body */ }
    if (res.ok) return { ok: true, data: body };
    const message = (body && typeof body === "object" && typeof (body as { error?: unknown }).error === "string" ? (body as { error: string }).error : "") || "Something went wrong. Please try again.";
    return { ok: false, unavailable: res.status === 404 || res.status === 405 || res.status === 501, conflict: res.status === 409, message };
}

export async function listExports(fetchFn: typeof fetch = fetch): Promise<ExportCall<DataExport[]>> {
    const r = await call("GET", BASE, fetchFn);
    return r.ok ? { ok: true, data: normalizeExports(r.data) } : r;
}

export async function startExport(fetchFn: typeof fetch = fetch): Promise<ExportCall<DataExport | null>> {
    const r = await call("POST", BASE, fetchFn);
    return r.ok ? { ok: true, data: normalizeExports(r.data)[0] ?? null } : r;
}

export async function getExport(id: string, fetchFn: typeof fetch = fetch): Promise<ExportCall<DataExport | null>> {
    const r = await call("GET", `${BASE}/${encodeURIComponent(id)}`, fetchFn);
    return r.ok ? { ok: true, data: normalizeExports(r.data)[0] ?? null } : r;
}
