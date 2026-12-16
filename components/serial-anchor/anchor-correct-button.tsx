"use client"

import { useState } from "react"
import { Pencil } from "lucide-react"
import { useAuth } from "@/components/auth-provider"
import { useEntitlements } from "@/components/entitlements/entitlements-provider"
import { AnchorCorrectionDialog } from "@/components/serial-anchor/anchor-correction-dialog"
import type { AnchorCorrectionResult, SerialAnchorView } from "@/hooks/use-serial-anchor"
import { isFirmAdminRole } from "@/lib/auth/roles"

interface Props {
    anchor: SerialAnchorView | null | undefined
    /** Reload whatever shows the anchor after a correction. */
    onCorrected?: (result: AnchorCorrectionResult) => void
    className?: string
}

/**
 * Link-style entry to the correction dialog. Shown to firm admins only, and only while the server says the
 * date can be corrected (on this serial, or on the root serial of its chain).
 */
export function AnchorCorrectButton({ anchor, onCorrected, className = "" }: Props) {
    const { user } = useAuth()
    const [open, setOpen] = useState(false)
    const { isModuleOn } = useEntitlements()
    if (!isModuleOn("serial-anchors")) return null
    if (!isFirmAdminRole(user?.role) || !anchor || anchor.mode !== "on") return null
    if (anchor.state !== "anchored" && anchor.state !== "undated") return null
    const target = anchor.correctOn || anchor.serial
    if (!anchor.canCorrect && !anchor.correctOn) return null
    const onRoot = target !== anchor.serial
    return (
        <>
            <button
                type="button"
                onClick={() => setOpen(true)}
                className={`inline-flex items-center gap-1 text-xs text-blue-400 underline underline-offset-2 hover:text-blue-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-400 rounded ${className}`}
            >
                <Pencil className="h-3 w-3" aria-hidden="true" />
                {onRoot ? <>Correct date on original serial <span className="font-mono">{target}</span></> : "Correct date"}
            </button>
            <AnchorCorrectionDialog serial={target} open={open} onOpenChange={setOpen} onCorrected={onCorrected} />
        </>
    )
}
