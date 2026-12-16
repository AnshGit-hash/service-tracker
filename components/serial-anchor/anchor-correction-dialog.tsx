"use client"

import { useEffect, useState } from "react"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { AlertTriangle, CheckCircle2, Loader2 } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import { anchorErrorMessage, todayIst as todayIso, type AnchorCorrectionResult, type SerialAnchorView } from "@/hooks/use-serial-anchor"
import { useEntitlements } from "@/components/entitlements/entitlements-provider"
import { formatDateDisplay } from "@/lib/utils"

const dialogClass = "sm:max-w-[480px] max-h-[90vh] overflow-y-auto bg-gray-900 text-white border-gray-800 shadow-2xl z-[100]"
const inputClass = "bg-gray-800 border-gray-700 text-white placeholder:text-gray-500"
const MIN_REASON = 10
const MAX_REASON = 300


interface Props {
    /** The serial the correction is made on (use the anchor's `correctOn`; the dialog offers the root itself if a replacement is given). */
    serial: string
    open: boolean
    onOpenChange: (open: boolean) => void
    /** Called after a successful correction so the screen behind can reload the anchor. */
    onCorrected?: (result: AnchorCorrectionResult) => void
}

/** Firm-admin only: change the purchase date of a serial's chain, with a mandatory reason. */
export function AnchorCorrectionDialog({ serial, open, onOpenChange, onCorrected }: Props) {
    const { isModuleOn } = useEntitlements()
    if (!isModuleOn("serial-anchors")) return null // module off: no dialog, and so no GET /api/serial-anchors
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className={dialogClass} onEscapeKeyDown={(e) => e.stopPropagation()}>
                {/* Mounted only while open, so every opening starts with a fresh form. */}
                <CorrectionBody serial={serial} onOpenChange={onOpenChange} onCorrected={onCorrected} />
            </DialogContent>
        </Dialog>
    )
}

function CorrectionBody({ serial, onOpenChange, onCorrected }: Omit<Props, "open">) {
    const { toast } = useToast()
    const [target, setTarget] = useState(serial)
    const [anchor, setAnchor] = useState<SerialAnchorView | null>(null)
    const [loadError, setLoadError] = useState<string | null>(null)
    const [loading, setLoading] = useState(true)
    const [reloadTick, setReloadTick] = useState(0)
    const [keepForm, setKeepForm] = useState(false)
    const [date, setDate] = useState("")
    const [reason, setReason] = useState("")
    const [busy, setBusy] = useState(false)
    const [formError, setFormError] = useState<string | null>(null)
    const [rootSerial, setRootSerial] = useState<string | null>(null)
    const [result, setResult] = useState<AnchorCorrectionResult | null>(null)

    useEffect(() => {
        let alive = true
        ;(async () => {
            let nextAnchor: SerialAnchorView | null = null
            let nextError: string | null = null
            try {
                const res = await fetch(`/api/serial-anchors?${new URLSearchParams({ serial: target })}`)
                const data = await res.json().catch(() => ({}))
                if (!res.ok || !data.anchor) nextError = anchorErrorMessage(data?.code, data?.error || "Could not load this serial number.")
                else nextAnchor = data.anchor
            } catch {
                nextError = "Could not load this serial number. Check your connection."
            }
            if (!alive) return
            setAnchor(nextAnchor)
            setLoadError(nextError)
            if (nextAnchor && !keepForm) setDate(nextAnchor.purchaseDate || "")
            setLoading(false)
        })()
        return () => { alive = false }
        // keepForm is read only to decide whether the typed date survives this reload
    }, [target, reloadTick]) // eslint-disable-line react-hooks/exhaustive-deps

    const reasonLength = reason.trim().length
    const dateOk = !!date && date >= "2000-01-01" && date <= todayIso()
    const reasonOk = reasonLength >= MIN_REASON && reasonLength <= MAX_REASON
    const unchanged = !!anchor && date === anchor.purchaseDate
    const canSubmit = !!anchor && anchor.mode === "on" && (anchor.state === "anchored" || anchor.state === "undated") && dateOk && reasonOk && !unchanged && !busy

    const submit = async (e: React.FormEvent) => {
        e.preventDefault()
        e.stopPropagation() // this dialog sits inside other forms in the React tree; its submit must not reach them
        if (!canSubmit || !anchor) return
        setBusy(true)
        setFormError(null)
        setRootSerial(null)
        try {
            const res = await fetch("/api/firm-admin/serial-anchors/correct", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ serial: target, purchaseDate: date, reason: reason.trim(), expectedVersion: anchor.version }),
            })
            const data = await res.json().catch(() => ({}))
            if (!res.ok) {
                const code: string | undefined = data?.code
                if (code === "CORRECT_ROOT_SERIAL" && data.rootSerial) setRootSerial(String(data.rootSerial))
                setFormError(anchorErrorMessage(code, data?.error || "Could not save the correction.", { rootSerial: data?.rootSerial }))
                if (code === "VERSION_CONFLICT") {
                    // Reload the newest date and keep what was typed so the admin can decide again.
                    setKeepForm(true)
                    setReloadTick((t) => t + 1)
                    toast({ title: "Date changed by someone else", description: "The latest saved date has been reloaded.", variant: "destructive" })
                }
                return
            }
            setResult(data as AnchorCorrectionResult)
            onCorrected?.(data as AnchorCorrectionResult)
        } catch {
            setFormError("Network error. Nothing was changed.")
        } finally {
            setBusy(false)
        }
    }

    const openRoot = () => {
        if (!rootSerial) return
        setKeepForm(false)
        setLoading(true)
        setAnchor(null)
        setTarget(rootSerial)
        setDate("")
        setFormError(null)
        setRootSerial(null)
    }

    const notCorrectable = anchor && !(anchor.mode === "on" && (anchor.state === "anchored" || anchor.state === "undated"))

    return (
        <>
                {result ? (
                    <div className="grid gap-4">
                        <DialogHeader>
                            <DialogTitle className="flex items-center gap-2"><CheckCircle2 className="h-5 w-5 text-green-400" /> Purchase date corrected</DialogTitle>
                            <DialogDescription className="text-gray-400">
                                {result.correction.previousDate ? <>From <strong className="text-gray-200">{formatDateDisplay(result.correction.previousDate)}</strong> to </> : <>Set to </>}
                                <strong className="text-gray-200">{formatDateDisplay(result.correction.newDate)}</strong>. Open RMA items and open on-site tickets were updated; closed jobs keep their date.
                            </DialogDescription>
                        </DialogHeader>
                        <div className="text-sm">
                            <div className="text-gray-400 mb-1">Serials that follow this date ({result.correction.affectedSerials.length})</div>
                            <ul className="flex flex-wrap gap-1.5" aria-label="Affected serials">
                                {result.correction.affectedSerials.map((s) => <li key={s} className="rounded bg-gray-800 border border-gray-700 px-2 py-0.5 font-mono text-xs">{s}</li>)}
                            </ul>
                        </div>
                        <DialogFooter><Button type="button" onClick={() => onOpenChange(false)}>Done</Button></DialogFooter>
                    </div>
                ) : (
                    <form onSubmit={submit} className="grid gap-4">
                        <DialogHeader>
                            <DialogTitle>Correct purchase date</DialogTitle>
                            <DialogDescription className="text-gray-400">
                                Serial <span className="font-mono text-gray-200">{target}</span>. Every replacement that follows this unit uses the new date. The change is recorded with your reason.
                            </DialogDescription>
                        </DialogHeader>

                        {loading && !anchor && <div className="flex items-center gap-2 text-sm text-gray-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>}
                        {loadError && <div role="alert" className="rounded-md border border-red-500/40 bg-red-950/30 p-3 text-sm text-red-200">{loadError}</div>}
                        {notCorrectable && (
                            <div role="alert" className="rounded-md border border-amber-500/40 bg-amber-950/30 p-3 text-sm text-amber-100">
                                {anchor!.mode !== "on" ? anchorErrorMessage("ANCHOR_MODE_OFF") : anchor!.state === "placeholder" ? anchorErrorMessage("PLACEHOLDER_SERIAL") : anchorErrorMessage("ANCHOR_NOT_FOUND")}
                            </div>
                        )}

                        {anchor && !notCorrectable && (
                            <>
                                <div className="rounded-md border border-gray-800 bg-gray-950/50 p-3 text-xs text-gray-300 space-y-1">
                                    <div>Now: <strong className="text-white">{anchor.purchaseDate ? formatDateDisplay(anchor.purchaseDate) : "no date"}</strong>{anchor.label ? <> · {anchor.label}</> : null}</div>
                                    {anchor.chain && anchor.chain.length > 1 && <div>Chain: <span className="font-mono">{anchor.chain.join(" → ")}</span></div>}
                                </div>
                                <div className="grid gap-2">
                                    <Label htmlFor="anchor-correct-date" className="text-gray-300">New purchase date <span className="text-red-500">*</span></Label>
                                    <Input id="anchor-correct-date" type="date" min="2000-01-01" max={todayIso()} value={date} onChange={(e) => setDate(e.target.value)} className={inputClass} required />
                                </div>
                                <div className="grid gap-2">
                                    <Label htmlFor="anchor-correct-reason" className="text-gray-300">Reason <span className="text-red-500">*</span></Label>
                                    <Textarea
                                        id="anchor-correct-reason"
                                        value={reason}
                                        onChange={(e) => setReason(e.target.value.slice(0, MAX_REASON))}
                                        maxLength={MAX_REASON}
                                        rows={3}
                                        placeholder="Why is the earlier date wrong? (10 to 300 characters)"
                                        aria-describedby="anchor-correct-reason-count"
                                        className={inputClass}
                                    />
                                    <div id="anchor-correct-reason-count" className={`text-xs text-right ${reasonLength > 0 && reasonLength < MIN_REASON ? "text-amber-300" : "text-gray-500"}`}>
                                        {reasonLength}/{MAX_REASON}{reasonLength < MIN_REASON ? ` · at least ${MIN_REASON} characters` : ""}
                                    </div>
                                </div>
                            </>
                        )}

                        {formError && (
                            <div role="alert" className="rounded-md border border-red-500/40 bg-red-950/30 p-3 text-sm text-red-200 flex gap-2">
                                <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                                <div className="space-y-2">
                                    <div>{formError}</div>
                                    {rootSerial && <Button type="button" size="sm" variant="outline" onClick={openRoot} className="h-8 border-red-400 bg-transparent text-red-100 hover:bg-red-900/40">Open {rootSerial}</Button>}
                                </div>
                            </div>
                        )}

                        <DialogFooter className="gap-2">
                            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
                            <Button type="submit" disabled={!canSubmit}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save correction</Button>
                        </DialogFooter>
                    </form>
                )}
        </>
    )
}
