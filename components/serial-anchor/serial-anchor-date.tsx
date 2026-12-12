"use client"

import { useEffect, useRef, useState } from "react"
import { Loader2, Lock } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { GrandfatheredNote, GrandfatherReviewButton, isGrandfathered } from "@/components/serial-anchor/grandfathered-note"
import { AnchorCorrectButton } from "@/components/serial-anchor/anchor-correct-button"
import { useEntitlements } from "@/components/entitlements/entitlements-provider"
import { anchorIsEnforced, anchorLocksDate, anchorRequiresDate, todayIst, useSerialAnchor, type SerialAnchorView } from "@/hooks/use-serial-anchor"

interface Props {
    id: string
    serial: string
    value: string
    onChange: (value: string) => void
    /**
     * Called instead of `onChange` when the field is filled from the server's locked date. Parents must use it to set
     * ONLY the purchase date (no warranty or charge recompute), so opening Edit never changes a flag or a charge.
     */
    onAutofill?: (value: string) => void
    /** Reports the anchor (or null) whenever it changes, so the parent can validate and hide old suggestions. */
    onAnchor?: (anchor: SerialAnchorView | null) => void
    companyId?: string
    jobKind?: "rma" | "on_site"
    jobId?: string
    /** Change this number to reload the anchor after a correction made elsewhere on the screen. */
    refreshToken?: number
    label?: string
    /** The field is required even when locking is off (RMA intake always asks for the date). */
    requiredAlways?: boolean
    max?: string
    labelClassName?: string
    inputClassName?: string
    /** The old "use this purchase date" suggestion; only shown while the date is not enforced by the server. */
    suggestion?: React.ReactNode
    /** Keep the field read-only for a reason the page already knows (for example the older replacement carry-over rule). */
    disabled?: boolean
    /** Extra text under the field in off/shadow mode (for example a warranty hint). */
    children?: React.ReactNode
}

/**
 * Purchase-date input that follows the serial purchase-date anchor: read-only with the origin label when the
 * server has fixed the date, mandatory (no "unknown") for a serial with no date yet, and a plain input otherwise.
 */
export function SerialAnchorDate({
    id, serial, value, onChange, onAutofill, onAnchor, companyId, jobKind, jobId, refreshToken, disabled = false, label = "Purchase Date", requiredAlways = false, max,
    labelClassName = "text-white text-xs", inputClassName = "bg-gray-800 border-gray-600 text-white", suggestion, children,
}: Props) {
    // Serial Purchase-Date Tracking off: no lookup (GET /api/serial-anchors would answer 403), plain date field.
    const { isModuleOn } = useEntitlements()
    const { anchor, loading, error, refresh } = useSerialAnchor({ serial, companyId, jobKind, jobId, refreshToken, enabled: isModuleOn("serial-anchors") })
    const locked = anchorLocksDate(anchor) && !anchor!.canEditOnThisJob
    const required = requiredAlways || anchorRequiresDate(anchor)
    const enforced = anchorIsEnforced(anchor)

    useEffect(() => { onAnchor?.(anchor) }, [anchor]) // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => () => { onAnchor?.(null) }, []) // eslint-disable-line react-hooks/exhaustive-deps

    // Put the server's date in the field while locked; take it out again if the serial changes to an unlocked one.
    const autoFilled = useRef<string | null>(null)
    const [replacedDate, setReplacedDate] = useState(false)
    useEffect(() => {
        if (locked && anchor?.purchaseDate) {
            autoFilled.current = anchor.purchaseDate
            if (value !== anchor.purchaseDate) {
                if (value) setReplacedDate(true) // eslint-disable-line react-hooks/set-state-in-effect
                ;(onAutofill ?? onChange)(anchor.purchaseDate)
            }
        } else if (autoFilled.current && value === autoFilled.current) {
            autoFilled.current = null
            setReplacedDate(false)
            ;(onAutofill ?? onChange)("")
        }
    }, [locked, anchor?.purchaseDate, value]) // eslint-disable-line react-hooks/exhaustive-deps

    const hintId = `${id}-hint`
    const describedBy = `${hintId}`

    return (
        <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
                <Label htmlFor={id} className={labelClassName}>
                    {label} {required && <span className="text-red-500" aria-hidden="true">*</span>}
                </Label>
                {locked && <span className="inline-flex items-center gap-1 text-[11px] text-blue-300"><Lock className="h-3 w-3" aria-hidden="true" /> Locked</span>}
            </div>
            <Input
                id={id}
                type="date"
                min={anchor?.mode === "on" ? "2000-01-01" : undefined}
                max={max ?? (anchor?.mode === "on" ? todayIst() : undefined)}
                value={value}
                onChange={(e) => { if (!locked) onChange(e.target.value) }}
                readOnly={locked}
                disabled={disabled}
                aria-readonly={locked || undefined}
                required={required}
                aria-describedby={describedBy}
                className={`${inputClassName} ${locked ? "opacity-80 cursor-not-allowed" : ""}`}
            />
            <div id={hintId} className="space-y-1 text-xs" aria-live="polite">
                {loading && <p className="flex items-center gap-1.5 text-gray-400"><Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> Checking this serial number…</p>}
                {error && <p className="text-amber-300">{error}</p>}
                {locked && replacedDate && (
                    <p className="text-amber-300">The date was replaced with the saved one for this serial. The warranty status was not changed; please check it.</p>
                )}
                {locked && anchor && (
                    <div className="text-blue-200">
                        {isGrandfathered(anchor) ? <GrandfatheredNote anchor={anchor} className="inline-flex" /> : (anchor.label || "The purchase date was set when this serial was first registered.")}{" "}
                        <span className="text-gray-400">It can&apos;t be changed on this job.</span>{" "}
                        <AnchorCorrectButton anchor={anchor} onCorrected={refresh} />
                        {/* Only the root of the chain can be reviewed; replacements inherit the root's date and show the note only. */}
                        {isGrandfathered(anchor) && anchor.kind === "root" && (
                            <div className="mt-1.5"><GrandfatherReviewButton anchor={anchor} onReviewed={refresh} /></div>
                        )}
                    </div>
                )}
                {!locked && anchor?.canEditOnThisJob && anchor.state === "anchored" && (
                    <p className="text-blue-200">
                        {anchor.label} <span className="text-gray-400">This is the only job for this serial, so you can still fix the date. Later jobs will use it.</span>
                    </p>
                )}
                {!locked && required && enforced && !anchor?.canEditOnThisJob && (
                    <p className="text-gray-400">Required. This is the first time this serial is registered: the date is saved and used on every later visit and replacement.</p>
                )}
                {!locked && anchor?.state === "collision" && (
                    <p className="text-amber-300">This serial number was first registered{anchor.registeredFor ? <> under <strong>{anchor.registeredFor}</strong></> : " under another brand"}. Check the serial and the brand.</p>
                )}
                {!locked && !enforced && suggestion}
                {!locked && children}
            </div>
        </div>
    )
}
