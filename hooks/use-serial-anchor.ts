"use client"

import { useCallback, useEffect, useState } from "react"

/**
 * Serial purchase-date anchor (milestone WS). The server decides everything; this hook only fetches and
 * hands back the view described in API_REFERENCE.md ("serial purchase-date anchor").
 */

export type AnchorMode = "off" | "shadow" | "on"
export type AnchorState = "none" | "anchored" | "undated" | "placeholder" | "collision"

export interface SerialAnchorView {
    serial: string
    mode: AnchorMode
    state: AnchorState
    kind: "root" | "replacement" | null
    purchaseDate: string | null // YYYY-MM-DD
    locked: boolean
    lockedReason: "anchored" | "inherited" | "grandfathered" | null
    label: string
    origin: string
    root?: {
        serial: string
        firstRegisteredOn?: string | null
        firstJob?: { kind: "rma" | "on_site"; code: string } | null
        source?: string
    } | null
    chain?: string[]
    replacedBy?: string[]
    canEditOnThisJob: boolean
    canCorrect: boolean
    correctOn?: string | null
    version: number
    registeredFor?: string
    /** Present when the date was kept from an older job to protect the cover the customer was shown (architecture 16.8.2). All fields are tolerated as missing. */
    grandfathered?: AnchorGrandfathered | null
}

export interface AnchorGrandfathered {
    firstRegistrationDate?: string | null
    keptDate?: string | null
    monthsLost?: number | null
    firstJobCode?: string | null
    keptJobCode?: string | null
    reviewed?: boolean
}

export interface AnchorCorrectionResult {
    success: true
    anchor: SerialAnchorView
    correction: { serial: string; previousDate: string | null; newDate: string; affectedSerials: string[] }
}

/** The purchase date must be typed and cannot be "unknown": a real serial with no anchored date, mode on. */
export const anchorRequiresDate = (a?: SerialAnchorView | null) => !!a && a.mode === "on" && (a.state === "none" || a.state === "undated")

/** The date is fixed by the server and must be shown read-only. */
export const anchorLocksDate = (a?: SerialAnchorView | null) => !!a && a.locked && !!a.purchaseDate

/** Mode `on` and the server is the authority for this serial's date (hide the old "use this date" suggestion). */
export const anchorIsEnforced = (a?: SerialAnchorView | null) => !!a && a.mode === "on"

export const normalizeSerialKey = (serial: string) => serial.trim().replace(/\s+/g, " ").toUpperCase()

/** Today's date in India (Asia/Kolkata), as YYYY-MM-DD. The server judges "today" in IST, so the web must too. */
export const todayIst = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date())

/**
 * Client-side check that mirrors the server. The range rules (not before 2000, not in the future) apply only when
 * the anchor mode is "on"; in off/shadow (or while the mode is unknown) only the old "required" check remains.
 */
export function validatePurchaseDate(value: string | null | undefined, mode?: AnchorMode | null): string | null {
    if (!value) return "The purchase date is required."
    if (mode !== "on") return null
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(new Date(`${value}T00:00:00Z`).getTime())) return "Enter a valid purchase date."
    if (value < "2000-01-01") return "The purchase date can't be before 1 January 2000."
    if (value > todayIst()) return "The purchase date can't be in the future."
    return null
}

const ERROR_MESSAGES: Record<string, string> = {
    SERIAL_REQUIRED: "Enter a serial number first.",
    PURCHASE_DATE_REQUIRED: "The purchase date is required for this serial number. It is saved once and reused on every later visit.",
    PURCHASE_DATE_INVALID: "The purchase date is not valid. It can't be in the future or before 1 January 2000.",
    ANCHOR_NOT_FOUND: "This serial number has no saved purchase date yet, so there is nothing to correct.",
    VERSION_CONFLICT: "Someone else changed this purchase date a moment ago. The latest date is shown now; check it and try again.",
    ANCHOR_MODE_OFF: "Purchase-date locking is not switched on for your firm, so dates can't be corrected here.",
    REASON_REQUIRED: "Give a reason of 10 to 300 characters.",
    DATE_INVALID: "The date is not valid. Use a date between 1 Jan 2000 and today.",
    PLACEHOLDER_SERIAL: "This looks like a placeholder serial (for example NA or 000), which never has a saved purchase date.",
    CORRECT_ROOT_SERIAL: "This unit is a replacement, so its date follows the original unit. Correct the date on the original serial instead.",
    NOT_GRANDFATHERED: "This serial does not have a kept longer cover to review.",
    CHAIN_ROOT_RE_ISSUED: "The original unit of this chain was issued again to another customer, so the date can't be changed from here.",
}

/** A clear message for a server error code; falls back to the server's own text. */
export function anchorErrorMessage(code: string | undefined | null, fallback?: string, extras?: { serial?: string; rootSerial?: string }) {
    let message = (code && ERROR_MESSAGES[code]) || fallback || "Something went wrong. Please try again."
    if (code === "PURCHASE_DATE_REQUIRED" && extras?.serial) message = `Serial ${extras.serial}: ${message}`
    if (code === "CORRECT_ROOT_SERIAL" && extras?.rootSerial) message = `This unit is a replacement. Correct the date on the original serial ${extras.rootSerial} instead.`
    return message
}

/** Throws an Error carrying the friendly message when a save response carries a known anchor code. */
export function anchorErrorFromResponse(body: { code?: string; error?: string; serial?: string; rootSerial?: string } | null | undefined, fallback: string): Error {
    return new Error(anchorErrorMessage(body?.code, body?.error || fallback, { serial: body?.serial, rootSerial: body?.rootSerial }))
}

interface Options {
    serial: string
    companyId?: string
    jobKind?: "rma" | "on_site"
    jobId?: string
    enabled?: boolean
    debounceMs?: number
    /** Change this number to reload the anchor (for example after a correction made elsewhere on the screen). */
    refreshToken?: number
}

interface Settled {
    key: string
    anchor: SerialAnchorView | null
    error: string | null
}

/** Debounced lookup of the anchor for a serial number. Resets immediately when the serial changes. */
export function useSerialAnchor({ serial, companyId, jobKind, jobId, enabled = true, debounceMs = 500, refreshToken = 0 }: Options) {
    const normalized = normalizeSerialKey(serial)
    const key = enabled && normalized ? [normalized, companyId || "", jobKind || "", jobId || ""].join("|") : ""
    const [settled, setSettled] = useState<Settled | null>(null)
    const [tick, setTick] = useState(0)

    useEffect(() => {
        if (!key) return
        const controller = new AbortController()
        const timer = setTimeout(async () => {
            // The server normalizes the serial the same way, so the normalized text is what is asked for.
            const qs = new URLSearchParams({ serial: normalized })
            if (companyId) qs.set("companyId", companyId)
            if (jobKind && jobId) {
                qs.set("jobKind", jobKind)
                qs.set("jobId", jobId)
            }
            try {
                const res = await fetch(`/api/serial-anchors?${qs.toString()}`, { signal: controller.signal })
                const data = await res.json().catch(() => ({}))
                if (controller.signal.aborted) return
                if (!res.ok) setSettled({ key, anchor: null, error: anchorErrorMessage(data?.code, data?.error || "Could not check this serial number.") })
                else setSettled({ key, anchor: data.anchor || null, error: null })
            } catch (e: unknown) {
                if ((e as Error)?.name === "AbortError" || controller.signal.aborted) return
                setSettled({ key, anchor: null, error: "Could not check this serial number. Check your connection." })
            }
        }, debounceMs)
        return () => {
            controller.abort()
            clearTimeout(timer)
        }
    }, [key, normalized, companyId, jobKind, jobId, tick, refreshToken, debounceMs])

    const current = settled && settled.key === key ? settled : null
    const refresh = useCallback(() => setTick((t) => t + 1), [])

    return {
        anchor: current?.anchor ?? null,
        error: current?.error ?? null,
        loading: !!key && !current,
        refresh,
    }
}
