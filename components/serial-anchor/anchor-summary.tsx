"use client"

import { ArrowRight, CalendarCheck } from "lucide-react"
import { AnchorCorrectButton } from "@/components/serial-anchor/anchor-correct-button"
import { GrandfatheredNote, GrandfatherReviewButton } from "@/components/serial-anchor/grandfathered-note"
import type { AnchorCorrectionResult, SerialAnchorView } from "@/hooks/use-serial-anchor"
import { useEntitlements } from "@/components/entitlements/entitlements-provider"
import { formatDateDisplay } from "@/lib/utils"

interface Props {
    anchor: SerialAnchorView | null | undefined
    /** Called after a firm admin corrected the date, so the view can reload. */
    onCorrected?: (result: AnchorCorrectionResult) => void
    /** Called after a firm admin kept the longer cover. Falls back to `onCorrected` (the callers only use it to reload). */
    onReviewed?: () => void
    className?: string
}

/** Purchase-date origin, root and replacement chain of a serial, for the history and lineage views. */
export function AnchorSummary({ anchor, onCorrected, onReviewed, className = "" }: Props) {
    const { isModuleOn } = useEntitlements()
    if (!isModuleOn("serial-anchors")) return null
    if (!anchor || anchor.mode === "off") return null
    if (anchor.state === "placeholder") return null
    const chain = anchor.chain && anchor.chain.length > 0 ? anchor.chain : []
    const root = anchor.root
    const hasDate = !!anchor.purchaseDate
    return (
        <section aria-label="Purchase date" className={`rounded-md border border-blue-500/30 bg-blue-500/5 p-3 text-sm text-blue-100 space-y-2 ${className}`}>
            <div className="flex items-start gap-2">
                <CalendarCheck className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
                <div className="space-y-0.5">
                    <div className="font-medium">
                        {hasDate ? <>Purchase date <span className="text-white">{formatDateDisplay(anchor.purchaseDate!)}</span></> : "No purchase date saved yet"}
                    </div>
                    {anchor.lockedReason === "grandfathered" || anchor.grandfathered
                        ? <GrandfatheredNote anchor={anchor} className="text-xs" />
                        : anchor.label && <div className="text-xs text-blue-200">{anchor.label}</div>}
                    {anchor.state === "collision" && <div className="text-xs text-amber-300">First registered{anchor.registeredFor ? <> under {anchor.registeredFor}</> : " under another brand"}.</div>}
                </div>
            </div>

            {root && root.serial && (
                <div className="text-xs text-blue-200">
                    Original unit: <span className="font-mono text-white">{root.serial}</span>
                    {root.firstRegisteredOn ? <> · first registered {formatDateDisplay(root.firstRegisteredOn)}</> : null}
                    {root.firstJob ? <> · {root.firstJob.kind === "rma" ? "RMA" : "on-site job"} <span className="font-mono text-white">{root.firstJob.code}</span></> : null}
                </div>
            )}

            {chain.length > 1 && (
                <div className="text-xs">
                    <div className="text-blue-200 mb-1">Replacement chain</div>
                    <ol className="flex flex-wrap items-center gap-1" aria-label="Replacement chain">
                        {chain.map((s, i) => (
                            <li key={`${s}-${i}`} className="flex items-center gap-1">
                                {i > 0 && <ArrowRight className="h-3 w-3 text-blue-300" aria-label="replaced by" />}
                                <span
                                    className={`rounded border px-1.5 py-0.5 font-mono ${s.toUpperCase() === anchor.serial.toUpperCase() ? "border-blue-400 bg-blue-500/20 text-white" : "border-gray-700 bg-gray-900/50 text-gray-200"}`}
                                    aria-current={s.toUpperCase() === anchor.serial.toUpperCase() ? "true" : undefined}
                                >
                                    {s}
                                </span>
                            </li>
                        ))}
                    </ol>
                </div>
            )}

            {anchor.replacedBy && anchor.replacedBy.length > 0 && (
                <div className="text-xs text-blue-200">
                    Later replaced by: {anchor.replacedBy.map((s, i) => <span key={s}>{i > 0 ? ", " : ""}<span className="font-mono text-white">{s}</span></span>)}
                </div>
            )}

            {anchor.kind === "root" && (
                <GrandfatherReviewButton anchor={anchor} onReviewed={onReviewed ?? (() => onCorrected?.(undefined as unknown as AnchorCorrectionResult))} />
            )}
            <AnchorCorrectButton anchor={anchor} onCorrected={onCorrected} />
        </section>
    )
}
