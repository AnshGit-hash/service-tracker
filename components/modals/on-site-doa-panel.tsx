"use client"

import { useEffect, useState } from "react"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/hooks/use-toast"
import { Loader2 } from "lucide-react"
import { DOA_STATUS_LABELS } from "@/lib/utils/on-site-doa"

/**
 * Office-side view of an on-site job's DOA ("dead on arrival") requests: the
 * engineer's reason and photos, and approving (picking the replacement unit),
 * rejecting or calling off the request. The engineer's side lives in the mobile app.
 */

const DOA_COLORS: Record<string, string> = {
    requested: "bg-red-600",
    approved: "bg-blue-600",
    rejected: "bg-gray-600",
    cancelled: "bg-gray-600",
    delivered: "bg-green-600",
}
const ACTIVE = ["requested", "approved"]

const fmtDate = (v: any) => (v ? new Date(v).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—")

type Dialogue = { kind: "approve"; doa: any } | { kind: "reject"; doa: any } | { kind: "cancel"; doa: any }

export function OnSiteDoaPanel({ request, onChanged }: { request: any; onChanged: () => void }) {
    const [dialogue, setDialogue] = useState<Dialogue | null>(null)
    const doas: any[] = [...(request.doaRequests || [])].reverse()
    if (doas.length === 0) return null

    return (
        <>
            <Card className="bg-gray-800 border-gray-700 mt-4">
                <CardHeader className="pb-2"><CardTitle className="text-white text-base">DOA (product beyond repair)</CardTitle></CardHeader>
                <CardContent className="space-y-4 text-sm text-gray-300">
                    {doas.map((d) => {
                        const active = ACTIVE.includes(d.status)
                        return (
                            <div key={d._id} className={`rounded-lg border p-3 space-y-2 ${active ? "border-red-600/60" : "border-gray-700"}`}>
                                <div className="flex items-center justify-between gap-2">
                                    <span className="text-xs text-gray-400">Requested {fmtDate(d.requestedAt)}</span>
                                    <Badge className={`${DOA_COLORS[d.status] || "bg-gray-600"} text-white`}>{DOA_STATUS_LABELS[d.status as keyof typeof DOA_STATUS_LABELS] || d.status}</Badge>
                                </div>
                                <div className="grid grid-cols-2 gap-3">
                                    <div><div className="text-gray-400 text-xs">Faulty unit</div><div className="text-white">{d.productName}{d.modelNo ? ` (${d.modelNo})` : ""}</div></div>
                                    <div><div className="text-gray-400 text-xs">Faulty serial</div><div className="text-white">{d.faultySerialNumber}</div></div>
                                </div>
                                <div><div className="text-gray-400 text-xs">Why it can&apos;t be repaired</div><div>{d.reason}</div></div>
                                {d.notes && <div><div className="text-gray-400 text-xs">Engineer&apos;s notes</div><div>{d.notes}</div></div>}
                                {(d.photos || []).length > 0 && (
                                    <div className="flex flex-wrap gap-3 pt-1">
                                        {d.photos.map((u: string) => (
                                            <a key={u} href={u} target="_blank" rel="noreferrer" className="block">
                                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                                <img src={u} alt="DOA evidence" className="h-20 w-20 rounded-md object-cover border border-gray-700" />
                                            </a>
                                        ))}
                                    </div>
                                )}
                                {d.replacement && d.status !== "rejected" && (
                                    <div className="rounded-md bg-gray-900/60 p-2 space-y-1">
                                        <div className="text-gray-400 text-xs">{d.status === "delivered" ? "Replacement handed over" : "Replacement to hand over"}</div>
                                        <div className="text-white">{d.replacement.productName}{d.replacement.modelNo ? ` (${d.replacement.modelNo})` : ""} · Serial {d.replacement.serialNumber}</div>
                                        <div className="text-xs text-gray-400">
                                            {d.replacement.stockItemId
                                                ? d.replacement.stockSource === "branch" || d.replacement.branchId
                                                    ? `From ${request.branchName ? `${request.branchName} stock` : "the service center's stock"}`
                                                    : "From the firm's replacement stock"
                                                : "Entered by hand (not in stock)"}
                                            {d.replacement.notes ? ` · ${d.replacement.notes}` : ""}
                                        </div>
                                    </div>
                                )}
                                {d.status === "delivered" && <div className="text-xs text-gray-400">Handed over {fmtDate(d.deliveredAt)}{d.faultyUnitStockedAtBranch
                                    ? `. The dead unit was added to ${request.branchName ? `${request.branchName}'s` : "the service center's"} faulty stock.`
                                    : d.faultyUnitStocked ? ". The dead unit was added to replacement stock as faulty." : ""}</div>}
                                {d.status === "rejected" && d.rejectReason && <div className="text-xs text-gray-400">Rejected: {d.rejectReason}</div>}
                                {d.status === "cancelled" && d.cancelReason && <div className="text-xs text-gray-400">Cancelled: {d.cancelReason}</div>}
                                {active && (
                                    <div className="flex flex-wrap gap-2 pt-1">
                                        {d.status === "requested" && (
                                            <>
                                                <Button size="sm" className="bg-green-600 hover:bg-green-700 text-white" onClick={() => setDialogue({ kind: "approve", doa: d })}>Approve and choose the unit</Button>
                                                <Button size="sm" variant="outline" className="border-orange-500/50 text-orange-300 bg-transparent hover:bg-orange-950/30" onClick={() => setDialogue({ kind: "reject", doa: d })}>Reject</Button>
                                            </>
                                        )}
                                        <Button size="sm" variant="outline" className="border-red-500/50 text-red-300 bg-transparent hover:bg-red-950/30" onClick={() => setDialogue({ kind: "cancel", doa: d })}>
                                            {d.status === "approved" ? "Call off (frees the unit)" : "Cancel request"}
                                        </Button>
                                    </div>
                                )}
                            </div>
                        )
                    })}
                </CardContent>
            </Card>

            {dialogue?.kind === "approve" && <ApproveDialog request={request} doa={dialogue.doa} onClose={() => setDialogue(null)} onDone={() => { setDialogue(null); onChanged() }} />}
            {dialogue?.kind === "reject" && <ReasonDialog request={request} doa={dialogue.doa} action="reject" onClose={() => setDialogue(null)} onDone={() => { setDialogue(null); onChanged() }} />}
            {dialogue?.kind === "cancel" && <ReasonDialog request={request} doa={dialogue.doa} action="cancel" onClose={() => setDialogue(null)} onDone={() => { setDialogue(null); onChanged() }} />}
        </>
    )
}

/** POSTs to an on-site flow endpoint and reports the outcome. */
function useAction(onDone: () => void, successTitle: string) {
    const { toast } = useToast()
    const [busy, setBusy] = useState(false)
    const run = async (url: string, body: any) => {
        setBusy(true)
        try {
            const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
            const data = await res.json().catch(() => ({}))
            if (res.ok) {
                toast({ title: successTitle })
                onDone()
            } else {
                toast({ title: "Error", description: data.error || "Something went wrong", variant: "destructive" })
            }
        } catch {
            toast({ title: "Error", description: "Network error", variant: "destructive" })
        } finally {
            setBusy(false)
        }
    }
    return { busy, run }
}

const dialogClass = "sm:max-w-[520px] bg-gray-900 text-white border-gray-800 shadow-2xl"
const inputClass = "bg-gray-800 border-gray-700 text-white"

function ApproveDialog({ request, doa, onClose, onDone }: { request: any; doa: any; onClose: () => void; onDone: () => void }) {
    const { toast } = useToast()
    const [options, setOptions] = useState<any[] | null>(null)
    const [source, setSource] = useState<{ kind: "firm" | "branch"; branchName: string | null }>({ kind: "firm", branchName: request.branchName ?? null })
    const [mode, setMode] = useState<"stock" | "manual">("stock")
    const [stockItemId, setStockItemId] = useState("")
    const [serialNumber, setSerialNumber] = useState("")
    const [productName, setProductName] = useState(doa.productName || "")
    const [modelNo, setModelNo] = useState(doa.modelNo || "")
    const [notes, setNotes] = useState("")
    const { busy, run } = useAction(onDone, "DOA approved. The engineer has been told.")

    useEffect(() => {
        let cancelled = false
        fetch(`/api/on-site/requests/${request._id}/doa/stock-options`)
            .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
            .then(({ ok, d }) => {
                if (cancelled) return
                if (!ok) throw new Error(d.error || "Could not load replacement stock.")
                const list = d.options || []
                setSource({ kind: d.source === "branch" ? "branch" : "firm", branchName: d.branchName ?? request.branchName ?? null })
                setOptions(list)
                if (list.length === 0) setMode("manual")
                else setStockItemId(list[0].id)
            })
            .catch((e) => {
                if (cancelled) return
                setOptions([])
                setMode("manual")
                toast({ title: "Error", description: e.message, variant: "destructive" })
            })
        return () => { cancelled = true }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [request._id])

    const valid = mode === "stock" ? !!stockItemId : serialNumber.trim().length > 0 && productName.trim().length > 0

    return (
        <Dialog open onOpenChange={onClose}>
            <DialogContent className={dialogClass}>
                <form onSubmit={(e) => {
                    e.preventDefault()
                    run(`/api/on-site/requests/${request._id}/doa/${doa._id}/approve`, mode === "stock" ? { stockItemId, notes } : { serialNumber, productName, modelNo, notes })
                }}>
                    <DialogHeader>
                        <DialogTitle>Approve DOA</DialogTitle>
                        <DialogDescription className="text-gray-400">
                            Choose the new unit the engineer hands over for {doa.productName} (serial {doa.faultySerialNumber}). The engineer is told, and closes the job with the customer&apos;s OTP.
                        </DialogDescription>
                    </DialogHeader>
                    <div className="grid gap-4 py-4">
                        <div className="flex gap-2">
                            <Button type="button" size="sm" variant={mode === "stock" ? "default" : "outline"} className={mode === "stock" ? "bg-blue-600 text-white" : "border-gray-600 bg-transparent text-white hover:bg-gray-800"} onClick={() => setMode("stock")} disabled={!options || options.length === 0}>{source.kind === "branch" ? `From ${source.branchName || "center"} stock` : "From replacement stock"}</Button>
                            <Button type="button" size="sm" variant={mode === "manual" ? "default" : "outline"} className={mode === "manual" ? "bg-blue-600 text-white" : "border-gray-600 bg-transparent text-white hover:bg-gray-800"} onClick={() => setMode("manual")}>Enter a serial</Button>
                        </div>

                        {options === null && <div className="flex items-center gap-2 text-sm text-gray-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading stock…</div>}

                        {mode === "stock" && options && options.length > 0 && (
                            <div className="grid gap-2">
                                <Label className="text-gray-300">Unit *</Label>
                                <select className={`${inputClass} rounded-md border px-3 py-2 text-sm`} value={stockItemId} onChange={(e) => setStockItemId(e.target.value)}>
                                    {options.map((o) => (
                                        <option key={o.id} value={o.id}>
                                            {o.suggested ? "★ " : ""}{o.productName}{o.modelNo ? ` (${o.modelNo})` : ""} · {o.serialNumber}
                                        </option>
                                    ))}
                                </select>
                                <p className="text-xs text-gray-500">★ marks units that match the product on this job. The unit is set aside for this ticket straight away.</p>
                            </div>
                        )}

                        {mode === "manual" && options && (
                            <>
                                {options.length === 0 && <p className="text-xs text-amber-300">{source.kind === "branch" ? `${source.branchName || "This service center"} has no unit available in its stock. Ask the firm to transfer one, or you can enter` : "No unit is available in replacement stock. You can enter"} the serial of a unit that is being sent from elsewhere.</p>}
                                <div className="grid gap-2"><Label className="text-gray-300">New unit&apos;s serial number *</Label><Input className={inputClass} value={serialNumber} onChange={(e) => setSerialNumber(e.target.value)} /></div>
                                <div className="grid grid-cols-2 gap-3">
                                    <div className="grid gap-2"><Label className="text-gray-300">Product *</Label><Input className={inputClass} value={productName} onChange={(e) => setProductName(e.target.value)} /></div>
                                    <div className="grid gap-2"><Label className="text-gray-300">Model</Label><Input className={inputClass} value={modelNo} onChange={(e) => setModelNo(e.target.value)} /></div>
                                </div>
                            </>
                        )}

                        <div className="grid gap-2"><Label className="text-gray-300">Note for the engineer (optional)</Label><Textarea className={inputClass} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
                    </div>
                    <DialogFooter>
                        <Button type="button" variant="outline" onClick={onClose} disabled={busy} className="border-gray-700 bg-transparent hover:bg-gray-800 text-white">Cancel</Button>
                        <Button type="submit" disabled={busy || !valid || options === null} className="bg-green-600 hover:bg-green-700 text-white">
                            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Approve
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    )
}

function ReasonDialog({ request, doa, action, onClose, onDone }: { request: any; doa: any; action: "reject" | "cancel"; onClose: () => void; onDone: () => void }) {
    const [reason, setReason] = useState("")
    const reject = action === "reject"
    const { busy, run } = useAction(onDone, reject ? "DOA rejected. The engineer goes back to work." : "DOA request cancelled")
    return (
        <Dialog open onOpenChange={onClose}>
            <DialogContent className={dialogClass}>
                <form onSubmit={(e) => { e.preventDefault(); run(`/api/on-site/requests/${request._id}/doa/${doa._id}/${action}`, { reason }) }}>
                    <DialogHeader>
                        <DialogTitle>{reject ? "Reject DOA" : "Cancel DOA request"}</DialogTitle>
                        <DialogDescription className="text-gray-400">
                            {reject
                                ? "The engineer goes back to work on the job and sees your reason."
                                : doa.status === "approved"
                                    ? "The unit set aside for this job goes back to stock and the engineer goes back to work."
                                    : "The engineer goes back to work on the job."}
                        </DialogDescription>
                    </DialogHeader>
                    <div className="grid gap-2 py-4"><Label className="text-gray-300">Reason (the engineer will see this) *</Label><Textarea className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
                    <DialogFooter>
                        <Button type="button" variant="outline" onClick={onClose} disabled={busy} className="border-gray-700 bg-transparent hover:bg-gray-800 text-white">Back</Button>
                        <Button type="submit" disabled={busy || reason.trim().length < 3} className="bg-red-600 hover:bg-red-700 text-white">
                            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{reject ? "Reject" : "Cancel request"}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    )
}
