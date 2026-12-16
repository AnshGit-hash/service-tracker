"use client"

import { useState } from "react"
import { CheckCircle2, Loader2, ShieldCheck } from "lucide-react"
import { useAuth } from "@/components/auth-provider"
import { useEntitlements } from "@/components/entitlements/entitlements-provider"
import { Button } from "@/components/ui/button"
import { anchorErrorMessage, type SerialAnchorView } from "@/hooks/use-serial-anchor"
import { formatDateDisplay } from "@/lib/utils"
import { isFirmAdminRole } from "@/lib/auth/roles"

const fmt = (d?: string | null) => (d ? formatDateDisplay(d) : null)

export const isGrandfathered = (a?: SerialAnchorView | null) => !!a && (a.lockedReason === "grandfathered" || !!a.grandfathered)

/** "Longer cover kept: first registered on X, cover kept from Y". Falls back to the server's label if the dates are missing. */
export function grandfatheredText(a: SerialAnchorView): string {
    const g = a.grandfathered
    const first = fmt(g?.firstRegistrationDate) || fmt(a.root?.firstRegisteredOn)
    const kept = fmt(g?.keptDate) || fmt(a.purchaseDate)
    if (first && kept) return `Longer cover kept: first registered on ${first}, cover kept from ${kept}.`
    return a.label || "Longer cover kept from before the switch."
}

export function GrandfatheredNote({ anchor, className = "" }: { anchor: SerialAnchorView; className?: string }) {
    const { isModuleOn } = useEntitlements()
    if (!isModuleOn("serial-anchors") || !isGrandfathered(anchor)) return null
    const g = anchor.grandfathered
    return (
        <p className={`flex items-start gap-1.5 text-emerald-200 ${className}`}>
            <ShieldCheck className="h-3.5 w-3.5 mt-0.5 shrink-0" aria-hidden="true" />
            <span>
                {grandfatheredText(anchor)}
                {g?.keptJobCode ? <> <span className="text-gray-400">(job <span className="font-mono">{g.keptJobCode}</span>)</span></> : null}
            </span>
        </p>
    )
}

/** Firm admin: accept the longer cover. No date change on the server; it only marks the case as reviewed. */
export function GrandfatherReviewButton({ anchor, onReviewed }: { anchor: SerialAnchorView; onReviewed?: () => void }) {
    const { user } = useAuth()
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [done, setDone] = useState(false)
    const { isModuleOn } = useEntitlements()
    if (!isModuleOn("serial-anchors")) return null
    if (!isFirmAdminRole(user?.role) || !isGrandfathered(anchor)) return null
    if (anchor.grandfathered?.reviewed) return <p className="text-xs text-gray-400 flex items-center gap-1"><CheckCircle2 className="h-3 w-3" aria-hidden="true" /> Longer cover reviewed.</p>
    if (done) return <p role="status" className="text-xs text-green-300 flex items-center gap-1"><CheckCircle2 className="h-3 w-3" aria-hidden="true" /> Longer cover kept and marked as reviewed.</p>

    const submit = async () => {
        setBusy(true)
        setError(null)
        try {
            const res = await fetch("/api/firm-admin/serial-anchors/grandfathered/review", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ serial: anchor.serial, expectedVersion: anchor.version }),
            })
            const data = await res.json().catch(() => ({}))
            if (!res.ok) {
                setError(anchorErrorMessage(data?.code, data?.error || "Could not save the review."))
                if (data?.code === "VERSION_CONFLICT") onReviewed?.()
                return
            }
            setDone(true)
            onReviewed?.()
        } catch {
            setError("Network error. Nothing was changed.")
        } finally {
            setBusy(false)
        }
    }

    return (
        <div className="space-y-1">
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={submit} className="h-7 text-xs border-emerald-500 text-emerald-100 hover:bg-emerald-900/40">
                {busy && <Loader2 className="h-3 w-3 mr-1 animate-spin" aria-hidden="true" />}
                Keep longer cover
            </Button>
            <p className="text-[11px] text-gray-400">To use the first-registration date instead, correct the date.</p>
            {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
        </div>
    )
}
