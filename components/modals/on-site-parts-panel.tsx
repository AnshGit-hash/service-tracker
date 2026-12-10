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
import { Loader2, Package } from "lucide-react"
import { useAuth } from "@/components/auth-provider"
import { useEntitlements } from "@/components/entitlements/entitlements-provider"
import { amountToCollect, effectiveWarrantyDecision, WARRANTY_REASON_LABELS, type WarrantyReason } from "@/lib/utils/on-site-warranty"

/**
 * Office-side view of an on-site job's warranty check and part requests: what
 * the engineer recorded (with photos), plus pricing a part, marking it sent,
 * cancelling it and changing the warranty decision. The engineer's side of this
 * flow lives in the mobile app.
 */

const PART_STATUS_LABELS: Record<string, string> = {
    requested: "Needs pricing",
    quoted: "Priced",
    sent: "Sent",
    received: "Received",
    cancelled: "Cancelled",
}
const PART_STATUS_COLORS: Record<string, string> = {
    requested: "bg-orange-600",
    quoted: "bg-blue-600",
    sent: "bg-cyan-600",
    received: "bg-green-600",
    cancelled: "bg-gray-600",
}
const ACTIVE = ["requested", "quoted", "sent"]

const fmtDate = (v: any) => (v ? new Date(v).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—")
const rupees = (n: number) => `₹${Number(n || 0).toLocaleString("en-IN")}`

type Dialogue =
    | { kind: "override" }
    | { kind: "quote"; part: any }
    | { kind: "dispatch"; part: any }
    | { kind: "cancel"; part: any }

function Photos({ items }: { items: { url: string; label: string }[] }) {
    if (items.length === 0) return null
    return (
        <div className="flex flex-wrap gap-3 pt-2">
            {items.map((p) => (
                <a key={p.url} href={p.url} target="_blank" rel="noreferrer" className="block">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={p.url} alt={p.label} className="h-20 w-20 rounded-md object-cover border border-gray-700" />
                    <div className="mt-1 text-center text-[11px] text-gray-400">{p.label}</div>
                </a>
            ))}
        </div>
    )
}

export function OnSitePartsPanel({ request, onChanged }: { request: any; onChanged: () => void }) {
    const { user } = useAuth()
    const [dialogue, setDialogue] = useState<Dialogue | null>(null)
    // Only the firm can change a warranty decision; a service center works with the one on record.
    const canOverrideWarranty = user?.role !== "branchManager"
    const warranty = request.warranty
    const parts: any[] = [...(request.partRequests || [])].reverse()
    const finished = request.status === "closed" || request.status === "cancelled"
    if (!warranty && parts.length === 0) return null

    const effective = effectiveWarrantyDecision(warranty)
    const override = warranty?.override

    return (
        <>
            {warranty && (
                <Card className="bg-gray-800 border-gray-700 mt-4">
                    <CardHeader className="pb-2">
                        <div className="flex items-center justify-between gap-2">
                            <CardTitle className="text-white text-base">Warranty</CardTitle>
                            <Badge className={`${effective === "in_warranty" ? "bg-green-600" : "bg-red-600"} text-white`}>{effective === "in_warranty" ? "In warranty" : "Out of warranty"}</Badge>
                        </div>
                    </CardHeader>
                    <CardContent className="space-y-2 text-sm text-gray-300">
                        {override && (
                            <div className="rounded-md border border-yellow-600/40 bg-yellow-900/20 p-2 text-yellow-200">
                                Changed by the office (the engineer found: {warranty.decision === "in_warranty" ? "in warranty" : "out of warranty"}). Reason: {override.reason}
                            </div>
                        )}
                        <div className="grid grid-cols-2 gap-3">
                            <div><div className="text-gray-400">Sale date</div><div>{fmtDate(warranty.saleDate)}</div></div>
                            <div><div className="text-gray-400">Warranty period</div><div>{warranty.warrantyMonths ?? "—"} {warranty.warrantyMonths != null ? "months" : ""}</div></div>
                            <div><div className="text-gray-400">Expires</div><div>{fmtDate(warranty.expiresOn)}</div></div>
                            <div><div className="text-gray-400">Because</div><div>{warranty.reasons?.length ? warranty.reasons.map((r: WarrantyReason) => WARRANTY_REASON_LABELS[r] || r).join(", ") : "Within the warranty period"}</div></div>
                        </div>
                        {warranty.notes && <div><div className="text-gray-400">Engineer&apos;s notes</div><div>{warranty.notes}</div></div>}
                        <Photos items={[...(warranty.invoiceUrl ? [{ url: warranty.invoiceUrl, label: "Invoice" }] : []), ...((warranty.evidencePhotos || []).map((u: string) => ({ url: u, label: "Damage" })))]} />
                        {!finished && canOverrideWarranty && (
                            <Button size="sm" variant="outline" className="border-gray-600 bg-transparent text-white hover:bg-gray-700 mt-2" onClick={() => setDialogue({ kind: "override" })}>
                                Change warranty decision
                            </Button>
                        )}
                    </CardContent>
                </Card>
            )}

            {parts.length > 0 && (
                <Card className="bg-gray-800 border-gray-700 mt-4">
                    <CardHeader className="pb-2"><CardTitle className="text-white text-base">Part requests</CardTitle></CardHeader>
                    <CardContent className="space-y-4 text-sm text-gray-300">
                        {parts.map((p) => {
                            const active = ACTIVE.includes(p.status)
                            return (
                                <div key={p._id} className={`rounded-lg border p-3 space-y-2 ${active ? "border-orange-600/60" : "border-gray-700"}`}>
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="text-xs text-gray-400">Requested {fmtDate(p.requestedAt)}</span>
                                        <Badge className={`${PART_STATUS_COLORS[p.status] || "bg-gray-600"} text-white`}>{PART_STATUS_LABELS[p.status] || p.status}</Badge>
                                    </div>
                                    <ul className="list-disc pl-5">
                                        {(p.items || []).map((i: any, idx: number) => <li key={idx}>{i.name}{i.quantity > 1 ? ` ×${i.quantity}` : ""}{i.notes ? ` (${i.notes})` : ""}</li>)}
                                    </ul>
                                    {p.notes && <div className="text-gray-400">{p.notes}</div>}
                                    <Photos items={(p.photos || []).map((u: string) => ({ url: u, label: "Part" }))} />
                                    {(p.issuedFromStock || []).length > 0 && (
                                        <div className="flex items-start gap-2 rounded-md bg-gray-900/60 p-2 text-xs text-gray-300">
                                            <Package className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-300" />
                                            <span>
                                                Issued from {request.branchName ? `${request.branchName} stock` : "service center stock"}:{" "}
                                                {(p.issuedFromStock as any[]).map((i) => `${i.name} ×${i.quantity}`).join(", ")}
                                            </span>
                                        </div>
                                    )}
                                    {p.quote && p.status !== "cancelled" && (
                                        <div className="grid grid-cols-3 gap-3 rounded-md bg-gray-900/60 p-2">
                                            <div><div className="text-gray-400 text-xs">Part cost</div><div>{rupees(p.quote.partsCost)}</div></div>
                                            <div><div className="text-gray-400 text-xs">Service charge</div><div>{rupees(p.quote.serviceCharge)}</div></div>
                                            <div><div className="text-gray-400 text-xs">Collect from customer</div><div className="font-medium text-white">{rupees(p.quote.collectFromCustomer)}</div></div>
                                        </div>
                                    )}
                                    {p.status === "sent" && p.expectedAt && <div className="text-xs text-gray-400">Expected {fmtDate(p.expectedAt)}</div>}
                                    {p.status === "cancelled" && p.cancelReason && <div className="text-xs text-gray-400">Cancelled: {p.cancelReason}</div>}
                                    {active && (
                                        <div className="flex flex-wrap gap-2 pt-1">
                                            {(p.status === "requested" || p.status === "quoted") && (
                                                <Button size="sm" className="bg-orange-600 hover:bg-orange-700 text-white" onClick={() => setDialogue({ kind: "quote", part: p })}>
                                                    {p.status === "requested" ? "Price the part" : "Change the price"}
                                                </Button>
                                            )}
                                            {p.status === "quoted" && (
                                                <Button size="sm" className="bg-cyan-600 hover:bg-cyan-700 text-white" onClick={() => setDialogue({ kind: "dispatch", part: p })}>Mark as sent</Button>
                                            )}
                                            <Button size="sm" variant="outline" className="border-red-500/50 text-red-300 bg-transparent hover:bg-red-950/30" onClick={() => setDialogue({ kind: "cancel", part: p })}>Cancel request</Button>
                                        </div>
                                    )}
                                </div>
                            )
                        })}
                    </CardContent>
                </Card>
            )}

            {dialogue?.kind === "override" && <OverrideDialog request={request} onClose={() => setDialogue(null)} onDone={() => { setDialogue(null); onChanged() }} />}
            {dialogue?.kind === "quote" && <QuoteDialog request={request} part={dialogue.part} onClose={() => setDialogue(null)} onDone={() => { setDialogue(null); onChanged() }} />}
            {dialogue?.kind === "dispatch" && <DispatchDialog request={request} part={dialogue.part} onClose={() => setDialogue(null)} onDone={() => { setDialogue(null); onChanged() }} />}
            {dialogue?.kind === "cancel" && <CancelDialog request={request} part={dialogue.part} onClose={() => setDialogue(null)} onDone={() => { setDialogue(null); onChanged() }} />}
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

const dialogClass = "sm:max-w-[460px] bg-gray-900 text-white border-gray-800 shadow-2xl"
const inputClass = "bg-gray-800 border-gray-700 text-white"

function Footer({ onClose, busy, disabled, label }: { onClose: () => void; busy: boolean; disabled?: boolean; label: string }) {
    return (
        <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy} className="border-gray-700 bg-transparent hover:bg-gray-800 text-white">Cancel</Button>
            <Button type="submit" disabled={busy || disabled} className="bg-blue-600 hover:bg-blue-700 text-white">
                {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{label}
            </Button>
        </DialogFooter>
    )
}

function OverrideDialog({ request, onClose, onDone }: { request: any; onClose: () => void; onDone: () => void }) {
    const current = effectiveWarrantyDecision(request.warranty)
    const [decision, setDecision] = useState(current === "in_warranty" ? "out_of_warranty" : "in_warranty")
    const [reason, setReason] = useState("")
    const { busy, run } = useAction(onDone, "Warranty decision changed")
    return (
        <Dialog open onOpenChange={onClose}>
            <DialogContent className={dialogClass}>
                <form onSubmit={(e) => { e.preventDefault(); run(`/api/on-site/requests/${request._id}/warranty/override`, { decision, reason }) }}>
                    <DialogHeader>
                        <DialogTitle>Change warranty decision</DialogTitle>
                        <DialogDescription className="text-gray-400">Currently {current === "in_warranty" ? "in warranty" : "out of warranty"}. Any priced part is recalculated and the engineer is told.</DialogDescription>
                    </DialogHeader>
                    <div className="grid gap-4 py-4">
                        <div className="grid gap-2">
                            <Label className="text-gray-300">New decision</Label>
                            <select className={`${inputClass} rounded-md border px-3 py-2 text-sm`} value={decision} onChange={(e) => setDecision(e.target.value)}>
                                <option value="in_warranty">In warranty</option>
                                <option value="out_of_warranty">Out of warranty</option>
                            </select>
                        </div>
                        <div className="grid gap-2">
                            <Label className="text-gray-300">Reason (the engineer will see this) *</Label>
                            <Textarea className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} />
                        </div>
                    </div>
                    <Footer onClose={onClose} busy={busy} disabled={reason.trim().length < 3 || decision === current} label="Change" />
                </form>
            </DialogContent>
        </Dialog>
    )
}

function QuoteDialog({ request, part, onClose, onDone }: { request: any; part: any; onClose: () => void; onDone: () => void }) {
    const inWarranty = effectiveWarrantyDecision(request.warranty) === "in_warranty"
    const existing = part.quote
    const [partsCost, setPartsCost] = useState(existing ? String(existing.partsCost) : "")
    const [serviceCharge, setServiceCharge] = useState(existing ? String(existing.serviceCharge) : "0")
    const [collect, setCollect] = useState(existing?.manualAmount ? String(existing.collectFromCustomer) : "")
    const [touched, setTouched] = useState(!!existing?.manualAmount)
    const [notes, setNotes] = useState(existing?.notes || "")
    const { busy, run } = useAction(onDone, "Part priced. The engineer has been told.")

    const num = (s: string) => (s.trim() === "" ? NaN : Number(s))
    const auto = amountToCollect(inWarranty ? "in_warranty" : "out_of_warranty", num(partsCost) || 0, num(serviceCharge) || 0)
    const shown = touched ? collect : String(auto)
    const valid = Number.isFinite(num(partsCost)) && num(partsCost) >= 0 && Number.isFinite(num(serviceCharge)) && num(serviceCharge) >= 0 && Number.isFinite(num(shown)) && num(shown) >= 0

    return (
        <Dialog open onOpenChange={onClose}>
            <DialogContent className={dialogClass}>
                <form onSubmit={(e) => { e.preventDefault(); run(`/api/on-site/requests/${request._id}/part-requests/${part._id}/quote`, { partsCost, serviceCharge, ...(touched ? { collectFromCustomer: collect } : {}), notes }) }}>
                    <DialogHeader>
                        <DialogTitle>Price the part</DialogTitle>
                        <DialogDescription className="text-gray-400">
                            {inWarranty ? "In warranty: the customer pays nothing unless you set an amount." : "Out of warranty: the customer pays the part cost plus the service charge."}
                        </DialogDescription>
                    </DialogHeader>
                    <div className="grid gap-4 py-4">
                        <div className="grid gap-2"><Label className="text-gray-300">Part cost (₹) *</Label><Input type="number" min="0" step="0.01" className={inputClass} value={partsCost} onChange={(e) => setPartsCost(e.target.value)} /></div>
                        <div className="grid gap-2"><Label className="text-gray-300">Service charge (₹)</Label><Input type="number" min="0" step="0.01" className={inputClass} value={serviceCharge} onChange={(e) => setServiceCharge(e.target.value)} /></div>
                        <div className="grid gap-2">
                            <Label className="text-gray-300">Collect from the customer (₹)</Label>
                            <Input type="number" min="0" step="0.01" className={inputClass} value={shown} onChange={(e) => { setTouched(true); setCollect(e.target.value) }} />
                            {touched && <button type="button" className="text-left text-xs text-blue-400" onClick={() => setTouched(false)}>Use the warranty rule again</button>}
                        </div>
                        <div className="grid gap-2"><Label className="text-gray-300">Note for the engineer (optional)</Label><Textarea className={inputClass} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
                    </div>
                    <Footer onClose={onClose} busy={busy} disabled={!valid} label="Approve and tell the engineer" />
                </form>
            </DialogContent>
        </Dialog>
    )
}

interface StockRow {
    requestedName: string
    requested: number
    partId: string
    quantity: string
}

function DispatchDialog({ request, part, onClose, onDone }: { request: any; part: any; onClose: () => void; onDone: () => void }) {
    const { toast } = useToast()
    const [expectedAt, setExpectedAt] = useState("")
    const [notes, setNotes] = useState("")
    // A center's stock is a Branches feature: with Branches off, dispatch has no stock options.
    const branchesOn = useEntitlements().isModuleOn("branches")
    const branchStockOn = !!request.branchId && branchesOn
    const [stockLoading, setStockLoading] = useState(branchStockOn)
    const [branchName, setBranchName] = useState<string | null>(request.branchName ?? null)
    const [stockParts, setStockParts] = useState<{ id: string; name: string; goodQty: number }[]>([])
    const [rows, setRows] = useState<StockRow[]>([])
    const { busy, run } = useAction(onDone, "Marked as sent. The engineer has been told.")

    // Tickets handled by a service center can be fulfilled straight from that center's stock.
    useEffect(() => {
        if (!branchStockOn) return
        let cancelled = false
        fetch(`/api/on-site/requests/${request._id}/part-requests/${part._id}/stock-options`)
            .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
            .then(({ ok, d }) => {
                if (cancelled) return
                if (!ok) throw new Error(d.error || "Could not load the center's stock.")
                setBranchName(d.branchName ?? request.branchName ?? null)
                setStockParts(d.parts || [])
                const suggestions: any[] = d.suggestions || []
                setRows((part.items || []).map((item: any) => {
                    const match = suggestions.find((s) => s.requestedName === item.name && s.partId)
                    const usable = match && match.enough
                    return {
                        requestedName: item.name,
                        requested: Number(item.quantity) || 1,
                        partId: usable ? String(match.partId) : "",
                        quantity: String(Number(item.quantity) || 1),
                    }
                }))
            })
            .catch((e) => {
                if (!cancelled) toast({ title: "Error", description: e.message, variant: "destructive" })
            })
            .finally(() => { if (!cancelled) setStockLoading(false) })
        return () => { cancelled = true }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [request._id, part._id])

    const setRow = (index: number, patch: Partial<StockRow>) => setRows((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)))
    const goodQtyOf = (partId: string) => stockParts.find((p) => p.id === partId)?.goodQty ?? 0
    const rowError = (r: StockRow) => {
        if (!r.partId) return null
        const q = Number(r.quantity)
        if (!Number.isInteger(q) || q < 1) return "Enter a whole quantity of 1 or more."
        if (q > goodQtyOf(r.partId)) return `Only ${goodQtyOf(r.partId)} in stock.`
        return null
    }
    const issuing = rows.filter((r) => r.partId)
    const invalid = rows.some((r) => rowError(r))

    return (
        <Dialog open onOpenChange={onClose}>
            <DialogContent className={dialogClass}>
                <form onSubmit={(e) => {
                    e.preventDefault()
                    const issueFromStock = issuing.map((r) => ({ partId: r.partId, quantity: Number(r.quantity) }))
                    run(`/api/on-site/requests/${request._id}/part-requests/${part._id}/dispatch`, { expectedAt, notes, ...(issueFromStock.length ? { issueFromStock } : {}) })
                }}>
                    <DialogHeader><DialogTitle>Mark as sent</DialogTitle><DialogDescription className="text-gray-400">The engineer is told the part is on its way.</DialogDescription></DialogHeader>
                    <div className="grid gap-4 py-4">
                        {request.branchId && (
                            <div className="grid gap-2 rounded-md border border-indigo-800/60 bg-indigo-950/20 p-3">
                                <div className="flex items-center gap-2 text-sm text-indigo-200"><Package className="h-4 w-4" /> Issue from {branchName ? `${branchName} stock` : "the center's stock"}</div>
                                {stockLoading && <div className="flex items-center gap-2 text-xs text-gray-400"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Checking stock…</div>}
                                {!stockLoading && stockParts.length === 0 && <p className="text-xs text-gray-400">This center has no parts in stock. Add them in the Stock tab, or mark the part as sent without issuing.</p>}
                                {!stockLoading && stockParts.length > 0 && rows.map((r, index) => {
                                    const error = rowError(r)
                                    return (
                                        <div key={`${r.requestedName}-${index}`} className="grid gap-1.5 rounded-md bg-gray-900/60 p-2">
                                            <div className="text-xs text-gray-300">Asked for: <span className="text-white">{r.requestedName}</span> ×{r.requested}</div>
                                            <div className="flex gap-2">
                                                <select className={`${inputClass} min-w-0 flex-1 rounded-md border px-2 py-1.5 text-sm`} value={r.partId} onChange={(e) => setRow(index, { partId: e.target.value })}>
                                                    <option value="">Not from stock (sent separately)</option>
                                                    {stockParts.map((p) => <option key={p.id} value={p.id} disabled={p.goodQty < 1}>{p.name} — {p.goodQty} in stock</option>)}
                                                </select>
                                                {r.partId && <Input type="number" min="1" step="1" className={`${inputClass} w-20`} value={r.quantity} onChange={(e) => setRow(index, { quantity: e.target.value })} />}
                                            </div>
                                            {error && <p className="text-xs text-red-400">{error}</p>}
                                        </div>
                                    )
                                })}
                                {issuing.length > 0 && <p className="text-xs text-gray-400">The quantities leave the center&apos;s good stock when you mark this as sent.</p>}
                            </div>
                        )}
                        <div className="grid gap-2"><Label className="text-gray-300">Expected on (optional)</Label><Input type="date" className={inputClass} value={expectedAt} onChange={(e) => setExpectedAt(e.target.value)} /></div>
                        <div className="grid gap-2"><Label className="text-gray-300">Courier / notes (optional)</Label><Textarea className={inputClass} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
                    </div>
                    <Footer onClose={onClose} busy={busy} disabled={stockLoading || invalid} label={issuing.length ? "Issue and mark sent" : "Mark sent"} />
                </form>
            </DialogContent>
        </Dialog>
    )
}

function CancelDialog({ request, part, onClose, onDone }: { request: any; part: any; onClose: () => void; onDone: () => void }) {
    const [reason, setReason] = useState("")
    const { busy, run } = useAction(onDone, "Part request cancelled")
    return (
        <Dialog open onOpenChange={onClose}>
            <DialogContent className={dialogClass}>
                <form onSubmit={(e) => { e.preventDefault(); run(`/api/on-site/requests/${request._id}/part-requests/${part._id}/cancel`, { reason }) }}>
                    <DialogHeader><DialogTitle>Cancel part request</DialogTitle><DialogDescription className="text-gray-400">The engineer goes back to work on the job.</DialogDescription></DialogHeader>
                    <div className="grid gap-2 py-4"><Label className="text-gray-300">Reason (the engineer will see this) *</Label><Textarea className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
                    <Footer onClose={onClose} busy={busy} disabled={reason.trim().length < 3} label="Cancel request" />
                </form>
            </DialogContent>
        </Dialog>
    )
}
