export interface ApiResult<T = any> {
    ok: boolean
    status: number
    data: T
    error?: string
}

/** fetch + JSON, never throws: network and parse failures come back as `ok: false` with an `error` message. */
export async function apiCall<T = any>(url: string, init?: RequestInit & { json?: unknown }): Promise<ApiResult<T>> {
    try {
        const { json, ...rest } = init ?? {}
        const res = await fetch(url, json === undefined ? rest : {
            ...rest,
            method: rest.method ?? "POST",
            headers: { "Content-Type": "application/json", ...(rest.headers ?? {}) },
            body: JSON.stringify(json),
        })
        const data = await res.json().catch(() => ({}))
        return { ok: res.ok, status: res.status, data, error: res.ok ? undefined : (data?.error || data?.message || `Request failed (${res.status})`) }
    } catch {
        return { ok: false, status: 0, data: {} as T, error: "Network error. Check your connection and try again." }
    }
}

export const shortDate = (value?: string | Date | null) => (value ? new Date(value).toLocaleDateString([], { day: "2-digit", month: "short", year: "numeric" }) : "—")
export const shortDateTime = (value?: string | Date | null) => (value ? new Date(value).toLocaleString([], { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—")
