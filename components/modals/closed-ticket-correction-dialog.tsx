"use client"

import { useRef, useState } from "react"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { AlertTriangle, CheckCircle2, Loader2 } from "lucide-react"
import { anchorErrorMessage, todayIst } from "@/hooks/use-serial-anchor"
import { AnchorCorrectionDialog } from "@/components/serial-anchor/anchor-correction-dialog"
import { formatDateDisplay } from "@/lib/utils"

const dialogClass = "sm:max-w-[480px] max-h-[90vh] overflow-y-auto bg-gray-900 text-white border-gray-800 shadow-2xl z-[100]"
const inputClass = "bg-gray-800 border-gray-700 text-white placeholder:text-gray-500"
const MIN_REASON = 10
const MAX_REASON = 300
const MAX_SERIAL = 120

interface CorrectionChange { field: "serialNumber" | "purchaseDate"; from: string | null; to: string | null }
interface CorrectionResult { message?: string; serialNumber: string; purchaseDate: string | null; locked?: boolean; changes: CorrectionChange[] }

const CODE_MESSAGES: Record<string, string> = {
    NOT_CLOSED: "This ticket is not closed, so it can be edited normally. Close this window and use Edit.",
    TICKET_CHANGED: "Someone changed this ticket while you were correcting it. Nothing was saved. Reload the ticket and try again.",
    REASON_REQUIRED: "Give a reason of 10 to 300 characters.",
    FIELD_NOT_ALLOWED: "Only the serial number and the purchase date can be corrected on a closed ticket.",
    NOTHING_TO_CORRECT: "Change the serial number or the purchase date first.",
    NO_CHANGE: "The values are the same as the ones already saved. Nothing to correct.",
    SERIAL_INVALID: "The serial number is not valid. Use 1 to 120 characters.",
    PURCHASE_DATE_INVALID: "The purchase date is not valid. Use a date between 1 Jan 2000 and today.",
    BODY_INVALID: "The correction could not be read. Please check the fields and try again.",
    DATE_LOCKED: "The purchase date of this serial is locked by its saved purchase date, so it can't be changed here.",
}

interface Props {
    ticketId: string
    ticketCode?: string
    currentSerial: string
    /** YYYY-MM-DD or empty */
    currentPurchaseDate: string
    open: boolean
    onOpenChange: (open: boolean) => void
    /** Called once after a successful correction so the ticket behind can reload. */
    onCorrected?: () => void
    /** Called when the ticket has to be reloaded (TICKET_CHANGED). */
    onReload?: () => void
}

/** Firm-admin only: fix the serial and/or purchase date of a CLOSED on-site ticket, with a mandatory reason. */
export function ClosedTicketCorrectionDialog(props: Props) {
    const { open, onOpenChange } = props
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className={dialogClass} onEscapeKeyDown={(e) => e.stopPropagation()}>
                {/* Mounted only while open, so every opening starts with a fresh form. */}
                <Body {...props} />
            </DialogContent>
        </Dialog>
    )
}

function Body({ ticketId, ticketCode, currentSerial, currentPurchaseDate, onOpenChange, onCorrected, onReload }: Props) {
    const [serial, setSerial] = useState(currentSerial)
    const [date, setDate] = useState(currentPurchaseDate)
    const [reason, setReason] = useState("")
    const [busy, setBusy] = useState(false)
    const busyRef = useRef(false)
    const [error, setError] = useState<{ code?: string; message: string } | null>(null)
    const [result, setResult] = useState<CorrectionResult | null>(null)
    const [anchorOpen, setAnchorOpen] = useState(false)

    const trimmedSerial = serial.trim()
    // Exact comparison after trimming: a case-only change (abc to ABC) is a change.
    const serialChanged = trimmedSerial !== currentSerial.trim()
    const dateChanged = date !== currentPurchaseDate
    const reasonLength = reason.trim().length
    const serialOk = !serialChanged || (trimmedSerial.length >= 1 && trimmedSerial.length <= MAX_SERIAL)
    const dateOk = !dateChanged || (/^\d{4}-\d{2}-\d{2}$/.test(date) && date >= "2000-01-01" && date <= todayIst())
    const reasonOk = reasonLength >= MIN_REASON && reasonLength <= MAX_REASON
    const canSubmit = (serialChanged || dateChanged) && serialOk && dateOk && reasonOk && !busy

    const submit = async (e: React.FormEvent) => {
        e.preventDefault()
        e.stopPropagation() // this dialog sits inside another dialog in the React tree; its submit must not reach it
        if (!canSubmit || busyRef.current) return
        busyRef.current = true
        setBusy(true)
        setError(null)
        try {
            // Only what changed, plus the reason.
            const body: Record<string, string> = { reason: reason.trim() }
            if (serialChanged) body.serialNumber = trimmedSerial
            if (dateChanged) body.purchaseDate = date
            const res = await fetch(`/api/on-site/requests/${ticketId}/closed-correction`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
            })
            const data = await res.json().catch(() => ({}))
            if (!res.ok) {
                const code: string | undefined = data?.code
                // NO_CHANGE: the server decides what counts as the same, so show its own wording.
                const message = (code === "NO_CHANGE" && typeof data?.error === "string" && data.error) || (code && CODE_MESSAGES[code]) || anchorErrorMessage(code, data?.error || "Could not save the correction.", { serial: trimmedSerial })
                setError({ code, message })
                return
            }
            setResult({ ...(data as CorrectionResult), changes: Array.isArray(data?.changes) ? data.changes : [] })
            onCorrected?.()
        } catch {
            setError({ message: "Network error. Nothing was changed." })
        } finally {
            busyRef.current = false
            setBusy(false)
        }
    }

    const fieldLabel = (f: string) => (f === "serialNumber" ? "Serial number" : "Purchase date")
    const showValue = (f: string, v: string | null) => (v ? (f === "purchaseDate" ? formatDateDisplay(v) : v) : "none")

    if (result) {
        return (
            <div className="grid gap-4">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2"><CheckCircle2 className="h-5 w-5 text-green-400" /> Ticket corrected</DialogTitle>
                    <DialogDescription className="text-gray-400">
                        The change was saved and added to the ticket&apos;s lifecycle timeline with your reason.
                    </DialogDescription>
                </DialogHeader>
                <ul className="space-y-2 text-sm" aria-label="What changed">
                    {result.changes.map((c) => (
                        <li key={c.field} className="rounded-md border border-gray-800 bg-gray-950/50 p-3">
                            <div className="text-gray-400 text-xs">{fieldLabel(c.field)}</div>
                            <div><span className="font-mono text-gray-300">{showValue(c.field, c.from)}</span> <span className="text-gray-500">to</span> <strong className="font-mono text-white">{showValue(c.field, c.to)}</strong></div>
                        </li>
                    ))}
                </ul>
                {result.locked && (
                    <div className="rounded-md border border-amber-500/40 bg-amber-950/30 p-3 text-sm text-amber-100">
                        The saved purchase date for this serial decided the date, so it may differ from the one you typed
                        {result.purchaseDate ? <> (now {formatDateDisplay(result.purchaseDate)})</> : null}.
                    </div>
                )}
                <DialogFooter><Button type="button" onClick={() => onOpenChange(false)}>Done</Button></DialogFooter>
            </div>
        )
    }

    return (
        <>
            <form onSubmit={submit} className="grid gap-4">
                <DialogHeader>
                    <DialogTitle>Correct serial / purchase date</DialogTitle>
                    <DialogDescription className="text-gray-400">
                        {ticketCode ? <>Closed ticket <span className="font-mono text-gray-200">{ticketCode}</span>. </> : null}
                        Nothing else on a closed ticket can change. The warranty decision is not recalculated. The correction is recorded with your reason.
                    </DialogDescription>
                </DialogHeader>

                <div className="grid gap-2">
                    <Label htmlFor="closed-correct-serial" className="text-gray-300">Serial number</Label>
                    <Input id="closed-correct-serial" value={serial} maxLength={MAX_SERIAL} onChange={(e) => setSerial(e.target.value)} className={inputClass} autoComplete="off" />
                </div>
                <div className="grid gap-2">
                    <Label htmlFor="closed-correct-date" className="text-gray-300">Purchase date</Label>
                    <Input id="closed-correct-date" type="date" min="2000-01-01" max={todayIst()} value={date} onChange={(e) => setDate(e.target.value)} className={inputClass} />
                    {dateChanged && !dateOk && <p className="text-xs text-amber-300">Use a date between 1 Jan 2000 and today.</p>}
                </div>
                <div className="grid gap-2">
                    <Label htmlFor="closed-correct-reason" className="text-gray-300">Reason <span className="text-red-500">*</span></Label>
                    <Textarea
                        id="closed-correct-reason"
                        value={reason}
                        onChange={(e) => setReason(e.target.value.slice(0, MAX_REASON))}
                        maxLength={MAX_REASON}
                        rows={3}
                        placeholder="Why is the saved value wrong? (10 to 300 characters)"
                        aria-describedby="closed-correct-reason-count"
                        className={inputClass}
                    />
                    <div id="closed-correct-reason-count" className={`text-xs text-right ${reasonLength > 0 && reasonLength < MIN_REASON ? "text-amber-300" : "text-gray-500"}`}>
                        {reasonLength}/{MAX_REASON}{reasonLength < MIN_REASON ? ` · at least ${MIN_REASON} characters` : ""}
                    </div>
                </div>

                {error && (
                    <div role="alert" className="rounded-md border border-red-500/40 bg-red-950/30 p-3 text-sm text-red-200 flex gap-2">
                        <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                        <div className="space-y-2">
                            <div>{error.message}</div>
                            {error.code === "DATE_LOCKED" && (
                                <>
                                    <div className="text-red-100/90">To change it, correct the saved purchase date of the serial itself. Every job that follows that date is updated.</div>
                                    <Button type="button" size="sm" variant="outline" onClick={() => setAnchorOpen(true)} className="h-8 border-red-400 bg-transparent text-red-100 hover:bg-red-900/40">Correct saved purchase date</Button>
                                </>
                            )}
                            {error.code === "TICKET_CHANGED" && (
                                <Button type="button" size="sm" variant="outline" onClick={() => { onReload?.(); onOpenChange(false) }} className="h-8 border-red-400 bg-transparent text-red-100 hover:bg-red-900/40">Reload ticket</Button>
                            )}
                        </div>
                    </div>
                )}

                <DialogFooter className="gap-2">
                    <Button type="button" variant="ghost" disabled={busy} onClick={() => onOpenChange(false)}>Cancel</Button>
                    <Button type="submit" disabled={!canSubmit}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save correction</Button>
                </DialogFooter>
            </form>
            <AnchorCorrectionDialog
                serial={currentSerial.trim()}
                open={anchorOpen}
                onOpenChange={setAnchorOpen}
                onCorrected={() => { setAnchorOpen(false); onCorrected?.() }}
            />
        </>
    )
}
