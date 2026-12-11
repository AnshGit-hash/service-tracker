// components/owner/api.ts
// Calls and load states for the owner's Administration area (docs/API.md L4). Each panel loads through `useOwnerResource`, so
// every data view has the same four states: loading, error, empty, ready, plus "unavailable" when the endpoint is not built yet
// (404/405/501): the panel then says "Coming in this release" and never shows invented data.

import { useCallback, useEffect, useState } from "react";

export type LoadState<T> =
    | { kind: "loading" }
    | { kind: "unavailable" }
    | { kind: "error"; message: string }
    | { kind: "ready"; data: T };

export interface OwnerFailure {
    ok: false;
    status: number;
    /** The endpoint does not exist on this server (yet). */
    unavailable: boolean;
    message: string;
    code?: string;
    fields?: Record<string, string>;
}
export type OwnerResult<T> = { ok: true; status: number; data: T } | OwnerFailure;

/** 404, 405 and 501 mean "no such endpoint on this server", not "the request failed". */
export function isUnavailableStatus(status: number): boolean {
    return status === 404 || status === 405 || status === 501;
}

const DEFAULT_ERROR = "Something went wrong. Please try again.";

/** JSON (or FormData) request to the API. Never throws. Auth is the httpOnly session cookie, like the rest of the web. */
export async function ownerRequest<T = unknown>(
    method: "GET" | "POST" | "PUT",
    path: string,
    body?: unknown,
    fetchFn: typeof fetch = fetch,
): Promise<OwnerResult<T>> {
    let res: Response;
    try {
        const isForm = typeof FormData !== "undefined" && body instanceof FormData;
        res = await fetchFn(path, {
            method,
            cache: "no-store",
            headers: body === undefined || isForm ? { Accept: "application/json" } : { Accept: "application/json", "Content-Type": "application/json" },
            body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
        });
    } catch {
        return { ok: false, status: 0, unavailable: false, message: "Could not reach the server. Check your connection and try again." };
    }
    let payload: unknown = null;
    try {
        payload = await res.json();
    } catch {
        /* empty or non-JSON body */
    }
    if (res.ok) return { ok: true, status: res.status, data: payload as T };
    const p = (payload && typeof payload === "object" ? payload : {}) as { error?: string; code?: string; fields?: Record<string, string> };
    return {
        ok: false,
        status: res.status,
        unavailable: isUnavailableStatus(res.status),
        message: p.error || DEFAULT_ERROR,
        code: p.code,
        fields: p.fields,
    };
}

/** Maps a finished GET to a panel state. */
export function toLoadState<T>(result: OwnerResult<T>): LoadState<T> {
    if (result.ok) return { kind: "ready", data: result.data };
    if (result.unavailable) return { kind: "unavailable" };
    return { kind: "error", message: result.message };
}

/** Loads `path` once, and again on `reload()`. `null` loads nothing (the caller has decided not to ask). */
export function useOwnerResource<T>(path: string | null): { state: LoadState<T>; reload: () => void; setData: (data: T) => void } {
    const [tick, setTick] = useState(0);
    const key = `${path}|${tick}`;
    // The result is tagged with the request it answers, so a reload or a new path shows "loading" without resetting state in an effect.
    const [result, setResult] = useState<{ key: string; state: LoadState<T> } | null>(null);

    useEffect(() => {
        if (path === null) return;
        let cancelled = false;
        ownerRequest<T>("GET", path).then((r) => {
            if (!cancelled) setResult({ key, state: toLoadState(r) });
        });
        return () => {
            cancelled = true;
        };
    }, [path, key]);

    const state: LoadState<T> = path !== null && result?.key === key ? result.state : { kind: "loading" };
    const reload = useCallback(() => setTick((t) => t + 1), []);
    const setData = useCallback((data: T) => setResult({ key, state: { kind: "ready", data } }), [key]);
    return { state, reload, setData };
}
