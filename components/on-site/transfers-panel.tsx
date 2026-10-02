"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useToast } from "@/hooks/use-toast"
import { ArrowDownToLine, ArrowUpFromLine, Check, Loader2, Plus, Trash2, Truck, X } from "lucide-react"
import { apiCall, shortDate, shortDateTime } from "@/components/on-site/api"

interface TransfersPanelProps {
    /** "firm" = firm admin / employee; "branch" = a service center's manager. */
    viewer: "firm" | "branch"
    /** Firm view only: narrow to one center. Without it the firm sees every center. */
    branchId?: string
    /** Firm view only: centers to choose from when sending stock. */
    branches?: { id: string; name: string }[]
    onChanged?: () => void
}

interface TransferItem { kind: "part" | "unit"; name: string; quantity: number; condition?: "good" | "faulty"; serialNumber?: string; notStocked?: boolean }
interface Transfer {
    id: string
    transferNo: string
    direction: "to_branch" | "to_firm"
    status: "in_transit" | "received" | "cancelled"
    branchId: string
    branchName: string
    items: TransferItem[]
    note?: string
    carrier?: string
    trackingNo?: string
    createdByName?: string
    createdAt: string
    receivedAt?: string
    receivedByName?: string
    receiveNote?: string
    cancelledAt?: string
    cancelReason?: string
}

const STATUS_STYLE: Record<string, string> = {
    in_transit: "bg-amber-600 text-white",
    received: "bg-green-700 text-white",
    cancelled: "bg-gray-600 text-white",
}
const STATUS_LABEL: Record<string, string> = { in_transit: "In transit", received: "Received", cancelled: "Cancelled" }

const dialogClass = "sm:max-w-[560px] bg-gray-900 text-white border-gray-800 shadow-2xl max-h-[90vh] overflow-y-auto"
const inputClass = "bg-gray-800 border-gray-700 text-white"

function itemSummary(items: TransferItem[]) {
    const units = items.filter((i) => i.kind === "unit").length
    const partQty = items.filter((i) => i.kind === "part").reduce((n, i) => n + i.quantity, 0)
    return [units ? `${units} unit${units === 1 ? "" : "s"}` : "", partQty ? `${partQty} part${partQty === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ") || "—"
}

export function TransfersPanel({ viewer, branchId, branches = [], onChanged }: TransfersPanelProps) {
    const { toast } = useToast()
    const [transfers, setTransfers] = useState<Transfer[]>([])
    const [loading, setLoading] = useState(true)
    const [statusFilter, setStatusFilter] = useState("all")
    const [creating, setCreating] = useState(false)
    const [receiving, setReceiving] = useState<Transfer | null>(null)
    const [cancelling, setCancelling] = useState<Transfer | null>(null)

    const load = useCallback(async () => {
        const params = new URLSearchParams({ limit: "100" })
        if (branchId) params.set("branchId", branchId)
        if (statusFilter !== "all") params.set("status", statusFilter)
        const r = await apiCall(`/api/on-site/transfers?${params}`)
        if (r.ok) setTransfers(r.data.transfers || [])
        else toast({ title: "Error", description: r.error, variant: "destructive" })
        setLoading(false)
    }, [branchId, statusFilter, toast])

    useEffect(() => { setLoading(true); load() }, [load])

    const changed = () => { load(); onChanged?.() }

    // Who may act on a transfer: a center receives what the firm sent and withdraws what it sent back;
    // the firm receives what centers send back and withdraws what it sent out.
    const canReceive = (t: Transfer) => t.status === "in_transit" && (viewer === "branch" ? t.direction === "to_branch" : t.direction === "to_firm")
    const canCancel = (t: Transfer) => t.status === "in_transit" && (viewer === "branch" ? t.direction === "to_firm" : true)

    const pending = transfers.filter((t) => t.status === "in_transit").length

    return (
        <div className="space-y-4">
            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div>
                    <h3 className="text-lg font-medium text-white flex items-center gap-2"><Truck className="h-5 w-5 text-blue-400" /> Stock Transfers</h3>
                    <p className="text-sm text-gray-400">
                        {viewer === "firm"
                            ? "Send replacement units and spare parts to a service center, and receive the faulty stock it sends back."
                            : "Receive stock the firm sends you, and send faulty or surplus stock back."}
                        {pending > 0 && <span className="ml-2 text-amber-400">{pending} in transit</span>}
                    </p>
                </div>
                <div className="flex gap-2">
                    <Select value={statusFilter} onValueChange={setStatusFilter}>
                        <SelectTrigger className="w-36 bg-gray-800 border-gray-600 text-white"><SelectValue /></SelectTrigger>
                        <SelectContent className="bg-gray-800 border-gray-600 text-white">
                            <SelectItem value="all">All</SelectItem>
                            <SelectItem value="in_transit">In transit</SelectItem>
                            <SelectItem value="received">Received</SelectItem>
                            <SelectItem value="cancelled">Cancelled</SelectItem>
                        </SelectContent>
                    </Select>
                    <Button onClick={() => setCreating(true)} className="bg-blue-600 hover:bg-blue-700">
                        <Plus className="mr-2 h-4 w-4" /> {viewer === "firm" ? "Send to Center" : "Send to Firm"}
                    </Button>
                </div>
            </div>

            {loading ? (
                <div className="flex items-center gap-2 py-10 text-gray-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading transfers...</div>
            ) : transfers.length === 0 ? (
                <Card className="bg-gray-800 border-gray-700"><CardContent className="py-10 text-center text-gray-500">No transfers yet.</CardContent></Card>
            ) : (
                <div className="space-y-3">
                    {transfers.map((t) => (
                        <Card key={t.id} className="bg-gray-800 border-gray-700">
                            <CardContent className="space-y-3 p-4">
                                <div className="flex flex-wrap items-start justify-between gap-2">
                                    <div className="flex items-center gap-3">
                                        {t.direction === "to_branch" ? <ArrowDownToLine className="h-5 w-5 text-blue-400" /> : <ArrowUpFromLine className="h-5 w-5 text-amber-400" />}
                                        <div>
                                            <div className="flex items-center gap-2">
                                                <span className="font-mono text-white">{t.transferNo}</span>
                                                <Badge className={STATUS_STYLE[t.status]}>{STATUS_LABEL[t.status]}</Badge>
                                            </div>
                                            <div className="text-sm text-gray-400">
                                                {t.direction === "to_branch" ? `Firm → ${t.branchName}` : `${t.branchName} → Firm`} · {itemSummary(t.items)}
                                            </div>
                                        </div>
                                    </div>
                                    <div className="text-right text-xs text-gray-500">
                                        <div>Sent {shortDateTime(t.createdAt)}{t.createdByName ? ` by ${t.createdByName}` : ""}</div>
                                        {t.receivedAt && <div>Received {shortDateTime(t.receivedAt)}{t.receivedByName ? ` by ${t.receivedByName}` : ""}</div>}
                                        {t.cancelledAt && <div>Cancelled {shortDate(t.cancelledAt)}</div>}
                                    </div>
                                </div>

                                <div className="rounded-md border border-gray-700 bg-gray-900/40">
                                    {t.items.map((item, idx) => (
                                        <div key={idx} className="flex items-center justify-between gap-3 border-b border-gray-800 px-3 py-1.5 text-sm last:border-0">
                                            <div className="min-w-0 text-gray-200">
                                                <span className="truncate">{item.name}</span>
                                                {item.serialNumber && <span className="ml-2 font-mono text-xs text-gray-500">{item.serialNumber}</span>}
                                            </div>
                                            <div className="flex shrink-0 items-center gap-2 text-xs">
                                                {item.kind === "part" && item.condition && <Badge className={item.condition === "faulty" ? "bg-red-700 text-white" : "bg-green-700 text-white"}>{item.condition}</Badge>}
                                                {item.notStocked && <Badge className="bg-amber-700 text-white">not in firm stock list</Badge>}
                                                <span className="text-gray-400">{item.kind === "part" ? `× ${item.quantity}` : "unit"}</span>
                                            </div>
                                        </div>
                                    ))}
                                </div>

                                {(t.carrier || t.trackingNo || t.note || t.receiveNote || t.cancelReason) && (
                                    <div className="space-y-0.5 text-xs text-gray-400">
                                        {(t.carrier || t.trackingNo) && <div>Carrier: {[t.carrier, t.trackingNo && `#${t.trackingNo}`].filter(Boolean).join(" ")}</div>}
                                        {t.note && <div>Note: {t.note}</div>}
                                        {t.receiveNote && <div>Receiving note: {t.receiveNote}</div>}
                                        {t.cancelReason && <div>Cancelled because: {t.cancelReason}</div>}
                                    </div>
                                )}

                                {(canReceive(t) || canCancel(t)) && (
                                    <div className="flex justify-end gap-2">
                                        {canCancel(t) && (
                                            <Button size="sm" variant="outline" className="border-red-700 text-red-300 hover:bg-red-900/30" onClick={() => setCancelling(t)}><X className="mr-1 h-4 w-4" />Cancel transfer</Button>
                                        )}
                                        {canReceive(t) && (
                                            <Button size="sm" className="bg-green-600 hover:bg-green-700" onClick={() => setReceiving(t)}><Check className="mr-1 h-4 w-4" />Mark received</Button>
                                        )}
                                    </div>
                                )}
                            </CardContent>
                        </Card>
                    ))}
                </div>
            )}

            {creating && (
                viewer === "firm"
                    ? <SendToCenterDialog branches={branches} fixedBranchId={branchId} onClose={() => setCreating(false)} onDone={() => { setCreating(false); changed() }} />
                    : <SendToFirmDialog onClose={() => setCreating(false)} onDone={() => { setCreating(false); changed() }} />
            )}
            {receiving && <ReceiveDialog transfer={receiving} onClose={() => setReceiving(null)} onDone={() => { setReceiving(null); changed() }} />}
            {cancelling && <CancelDialog transfer={cancelling} onClose={() => setCancelling(null)} onDone={() => { setCancelling(null); changed() }} />}
        </div>
    )
}

function ReceiveDialog({ transfer, onClose, onDone }: { transfer: Transfer; onClose: () => void; onDone: () => void }) {
    const { toast } = useToast()
    const [saving, setSaving] = useState(false)
    const [note, setNote] = useState("")

    const submit = async () => {
        setSaving(true)
        const r = await apiCall(`/api/on-site/transfers/${transfer.id}/receive`, { json: { note: note.trim() || undefined } })
        setSaving(false)
        if (!r.ok) return toast({ title: "Could not receive", description: r.error, variant: "destructive" })
        toast({ title: "Transfer received", description: r.data.message })
        onDone()
    }

    return (
        <Dialog open onOpenChange={onClose}>
            <DialogContent className={dialogClass}>
                <DialogHeader>
                    <DialogTitle>Receive {transfer.transferNo}</DialogTitle>
                    <DialogDescription className="text-gray-400">
                        Confirm the {itemSummary(transfer.items)} arrived. {transfer.direction === "to_branch" ? "They are added to this center's stock." : "Faulty units go to the firm's unrepaired list; good ones return to its available stock."}
                    </DialogDescription>
                </DialogHeader>
                <div className="grid gap-1.5 py-2">
                    <Label className="text-gray-300">Note (optional)</Label>
                    <Textarea value={note} onChange={(e) => setNote(e.target.value)} className={`${inputClass} min-h-[70px]`} placeholder="e.g. one box was damaged" />
                </div>
                <DialogFooter>
                    <Button variant="outline" onClick={onClose} disabled={saving} className="border-gray-700 bg-transparent text-white hover:bg-gray-800">Close</Button>
                    <Button onClick={submit} disabled={saving} className="bg-green-600 hover:bg-green-700 text-white">{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Confirm received</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}

function CancelDialog({ transfer, onClose, onDone }: { transfer: Transfer; onClose: () => void; onDone: () => void }) {
    const { toast } = useToast()
    const [saving, setSaving] = useState(false)
    const [reason, setReason] = useState("")

    const submit = async () => {
        setSaving(true)
        const r = await apiCall(`/api/on-site/transfers/${transfer.id}/cancel`, { json: { reason: reason.trim() || undefined } })
        setSaving(false)
        if (!r.ok) return toast({ title: "Could not cancel", description: r.error, variant: "destructive" })
        toast({ title: "Transfer cancelled", description: "The stock went back to the sender." })
        onDone()
    }

    return (
        <Dialog open onOpenChange={onClose}>
            <DialogContent className={dialogClass}>
                <DialogHeader>
                    <DialogTitle>Cancel {transfer.transferNo}?</DialogTitle>
                    <DialogDescription className="text-gray-400">Everything on it goes back to the sender&apos;s stock. This only works while it is still in transit.</DialogDescription>
                </DialogHeader>
                <div className="grid gap-1.5 py-2">
                    <Label className="text-gray-300">Reason (optional)</Label>
                    <Input value={reason} onChange={(e) => setReason(e.target.value)} className={inputClass} placeholder="e.g. sent by mistake" />
                </div>
                <DialogFooter>
                    <Button variant="outline" onClick={onClose} disabled={saving} className="border-gray-700 bg-transparent text-white hover:bg-gray-800">Keep it</Button>
                    <Button onClick={submit} disabled={saving} className="bg-red-600 hover:bg-red-700 text-white">{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Cancel transfer</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}

function ShippingFields({ value, onChange }: { value: { note: string; carrier: string; trackingNo: string }; onChange: (v: { note: string; carrier: string; trackingNo: string }) => void }) {
    return (
        <>
            <div className="grid grid-cols-2 gap-3">
                <div className="grid gap-1.5"><Label className="text-gray-300">Carrier</Label><Input value={value.carrier} onChange={(e) => onChange({ ...value, carrier: e.target.value })} className={inputClass} placeholder="Courier / transport" /></div>
                <div className="grid gap-1.5"><Label className="text-gray-300">Tracking / LR no.</Label><Input value={value.trackingNo} onChange={(e) => onChange({ ...value, trackingNo: e.target.value })} className={inputClass} /></div>
            </div>
            <div className="grid gap-1.5"><Label className="text-gray-300">Note</Label><Textarea value={value.note} onChange={(e) => onChange({ ...value, note: e.target.value })} className={`${inputClass} min-h-[60px]`} /></div>
        </>
    )
}

function SendToCenterDialog({ branches, fixedBranchId, onClose, onDone }: { branches: { id: string; name: string }[]; fixedBranchId?: string; onClose: () => void; onDone: () => void }) {
    const { toast } = useToast()
    const [saving, setSaving] = useState(false)
    const [loading, setLoading] = useState(true)
    const [branchId, setBranchId] = useState(fixedBranchId || "")
    const [units, setUnits] = useState<{ id: string; productName: string; modelNo: string; serialNumber: string }[]>([])
    const [picked, setPicked] = useState<Set<string>>(new Set())
    const [filter, setFilter] = useState("")
    const [parts, setParts] = useState<{ name: string; quantity: string }[]>([])
    const [ship, setShip] = useState({ note: "", carrier: "", trackingNo: "" })

    useEffect(() => {
        apiCall("/api/on-site/transfers/firm-stock").then((r) => {
            if (r.ok) setUnits(r.data.units || [])
            setLoading(false)
        })
    }, [])

    const shown = useMemo(() => {
        const f = filter.trim().toLowerCase()
        return units.filter((u) => !f || u.serialNumber.toLowerCase().includes(f) || u.productName.toLowerCase().includes(f))
    }, [units, filter])

    const toggle = (id: string) => setPicked((prev) => { const next = new Set(prev); next.has(id) ? next.delete(id) : next.add(id); return next })

    const submit = async () => {
        if (!branchId) return toast({ title: "Choose a service center", variant: "destructive" })
        const partLines = parts.filter((p) => p.name.trim()).map((p) => ({ name: p.name.trim(), quantity: Number(p.quantity) || 0 }))
        if (partLines.some((p) => p.quantity <= 0)) return toast({ title: "Enter a quantity for each part", variant: "destructive" })
        if (picked.size + partLines.length === 0) return toast({ title: "Choose at least one unit or part", variant: "destructive" })
        setSaving(true)
        const r = await apiCall("/api/on-site/transfers", {
            json: { branchId, unitIds: Array.from(picked), parts: partLines, note: ship.note.trim() || undefined, carrier: ship.carrier.trim() || undefined, trackingNo: ship.trackingNo.trim() || undefined },
        })
        setSaving(false)
        if (!r.ok) return toast({ title: "Could not create the transfer", description: r.error, variant: "destructive" })
        toast({ title: "Transfer created", description: r.data.transferNo ? `${r.data.transferNo} is on its way.` : undefined })
        onDone()
    }

    return (
        <Dialog open onOpenChange={onClose}>
            <DialogContent className={dialogClass}>
                <DialogHeader>
                    <DialogTitle>Send stock to a service center</DialogTitle>
                    <DialogDescription className="text-gray-400">Units leave your stock now and join the center&apos;s once it confirms receipt.</DialogDescription>
                </DialogHeader>
                <div className="grid gap-4 py-2">
                    {!fixedBranchId && (
                        <div className="grid gap-1.5">
                            <Label className="text-gray-300">Service center *</Label>
                            <Select value={branchId} onValueChange={setBranchId}>
                                <SelectTrigger className={inputClass}><SelectValue placeholder="Choose a center" /></SelectTrigger>
                                <SelectContent className="bg-gray-800 border-gray-700 text-white">
                                    {branches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
                                </SelectContent>
                            </Select>
                        </div>
                    )}

                    <div className="grid gap-1.5">
                        <Label className="text-gray-300">Replacement units from your stock {picked.size > 0 && <span className="text-blue-400">({picked.size} chosen)</span>}</Label>
                        <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter by product or serial..." className={inputClass} />
                        <div className="max-h-48 overflow-y-auto rounded-md border border-gray-700 bg-gray-900/40">
                            {loading ? (
                                <div className="p-3 text-sm text-gray-500">Loading...</div>
                            ) : shown.length === 0 ? (
                                <div className="p-3 text-sm text-gray-500">{units.length === 0 ? "No available units in your replacement stock." : "No units match."}</div>
                            ) : shown.map((u) => (
                                <label key={u.id} className="flex cursor-pointer items-center gap-3 border-b border-gray-800 px-3 py-2 text-sm last:border-0 hover:bg-gray-800/60">
                                    <Checkbox checked={picked.has(u.id)} onCheckedChange={() => toggle(u.id)} />
                                    <span className="text-gray-200">{u.productName}</span>
                                    <span className="ml-auto font-mono text-xs text-gray-400">{u.serialNumber}</span>
                                </label>
                            ))}
                        </div>
                    </div>

                    <div className="grid gap-1.5">
                        <div className="flex items-center justify-between">
                            <Label className="text-gray-300">Spare parts</Label>
                            <Button type="button" size="sm" variant="outline" className="border-gray-600 text-white hover:bg-gray-700" onClick={() => setParts((p) => [...p, { name: "", quantity: "1" }])}><Plus className="mr-1 h-3.5 w-3.5" />Add part</Button>
                        </div>
                        {parts.map((p, i) => (
                            <div key={i} className="flex gap-2">
                                <Input value={p.name} onChange={(e) => setParts((all) => all.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} placeholder="Part name" className={inputClass} />
                                <Input type="number" min="1" value={p.quantity} onChange={(e) => setParts((all) => all.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)))} className={`${inputClass} w-24`} />
                                <Button type="button" size="icon" variant="outline" className="border-red-700 text-red-300 hover:bg-red-900/30" onClick={() => setParts((all) => all.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
                            </div>
                        ))}
                    </div>

                    <ShippingFields value={ship} onChange={setShip} />
                </div>
                <DialogFooter>
                    <Button variant="outline" onClick={onClose} disabled={saving} className="border-gray-700 bg-transparent text-white hover:bg-gray-800">Cancel</Button>
                    <Button onClick={submit} disabled={saving} className="bg-blue-600 hover:bg-blue-700 text-white">{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Send</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}

function SendToFirmDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
    const { toast } = useToast()
    const [saving, setSaving] = useState(false)
    const [loading, setLoading] = useState(true)
    const [units, setUnits] = useState<{ id: string; productName: string; serialNumber: string; status: string }[]>([])
    const [stockParts, setStockParts] = useState<{ id: string; name: string; goodQty: number; faultyQty: number }[]>([])
    const [picked, setPicked] = useState<Set<string>>(new Set())
    const [lines, setLines] = useState<{ partId: string; quantity: string; condition: "good" | "faulty" }[]>([])
    const [ship, setShip] = useState({ note: "", carrier: "", trackingNo: "" })

    useEffect(() => {
        Promise.all([apiCall("/api/on-site/branch-stock/units"), apiCall("/api/on-site/branch-stock/parts")]).then(([u, p]) => {
            if (u.ok) setUnits((u.data.units || []).filter((x: any) => x.status === "faulty" || x.status === "available"))
            if (p.ok) setStockParts((p.data.parts || []).filter((x: any) => x.goodQty > 0 || x.faultyQty > 0))
            setLoading(false)
        })
    }, [])

    const toggle = (id: string) => setPicked((prev) => { const next = new Set(prev); next.has(id) ? next.delete(id) : next.add(id); return next })

    const submit = async () => {
        const parts = lines.filter((l) => l.partId).map((l) => ({ partId: l.partId, quantity: Number(l.quantity) || 0, condition: l.condition }))
        if (parts.some((p) => p.quantity <= 0)) return toast({ title: "Enter a quantity for each part", variant: "destructive" })
        if (picked.size + parts.length === 0) return toast({ title: "Choose at least one unit or part", variant: "destructive" })
        setSaving(true)
        const r = await apiCall("/api/on-site/transfers", {
            json: { unitIds: Array.from(picked), parts, note: ship.note.trim() || undefined, carrier: ship.carrier.trim() || undefined, trackingNo: ship.trackingNo.trim() || undefined },
        })
        setSaving(false)
        if (!r.ok) return toast({ title: "Could not create the transfer", description: r.error, variant: "destructive" })
        toast({ title: "Transfer created", description: r.data.transferNo ? `${r.data.transferNo} is on its way to the firm.` : undefined })
        onDone()
    }

    const partOf = (id: string) => stockParts.find((p) => p.id === id)

    return (
        <Dialog open onOpenChange={onClose}>
            <DialogContent className={dialogClass}>
                <DialogHeader>
                    <DialogTitle>Send stock back to the firm</DialogTitle>
                    <DialogDescription className="text-gray-400">Faulty parts and dead units go back for replacement or repair. Surplus good stock can go back too.</DialogDescription>
                </DialogHeader>
                <div className="grid gap-4 py-2">
                    <div className="grid gap-1.5">
                        <Label className="text-gray-300">Units {picked.size > 0 && <span className="text-blue-400">({picked.size} chosen)</span>}</Label>
                        <div className="max-h-44 overflow-y-auto rounded-md border border-gray-700 bg-gray-900/40">
                            {loading ? (
                                <div className="p-3 text-sm text-gray-500">Loading...</div>
                            ) : units.length === 0 ? (
                                <div className="p-3 text-sm text-gray-500">No dead or spare units to send.</div>
                            ) : units.map((u) => (
                                <label key={u.id} className="flex cursor-pointer items-center gap-3 border-b border-gray-800 px-3 py-2 text-sm last:border-0 hover:bg-gray-800/60">
                                    <Checkbox checked={picked.has(u.id)} onCheckedChange={() => toggle(u.id)} />
                                    <span className="text-gray-200">{u.productName}</span>
                                    <Badge className={u.status === "faulty" ? "bg-red-700 text-white" : "bg-green-700 text-white"}>{u.status === "faulty" ? "dead" : "spare"}</Badge>
                                    <span className="ml-auto font-mono text-xs text-gray-400">{u.serialNumber}</span>
                                </label>
                            ))}
                        </div>
                    </div>

                    <div className="grid gap-1.5">
                        <div className="flex items-center justify-between">
                            <Label className="text-gray-300">Spare parts</Label>
                            <Button type="button" size="sm" variant="outline" className="border-gray-600 text-white hover:bg-gray-700" disabled={stockParts.length === 0} onClick={() => setLines((l) => [...l, { partId: "", quantity: "1", condition: "faulty" }])}><Plus className="mr-1 h-3.5 w-3.5" />Add part</Button>
                        </div>
                        {lines.map((l, i) => {
                            const part = partOf(l.partId)
                            const max = part ? (l.condition === "faulty" ? part.faultyQty : part.goodQty) : undefined
                            return (
                                <div key={i} className="flex gap-2">
                                    <Select value={l.partId} onValueChange={(v) => setLines((all) => all.map((x, j) => (j === i ? { ...x, partId: v } : x)))}>
                                        <SelectTrigger className={`${inputClass} flex-1`}><SelectValue placeholder="Part" /></SelectTrigger>
                                        <SelectContent className="bg-gray-800 border-gray-700 text-white">
                                            {stockParts.map((p) => <SelectItem key={p.id} value={p.id}>{p.name} ({p.goodQty} good · {p.faultyQty} faulty)</SelectItem>)}
                                        </SelectContent>
                                    </Select>
                                    <Select value={l.condition} onValueChange={(v) => setLines((all) => all.map((x, j) => (j === i ? { ...x, condition: v as "good" | "faulty" } : x)))}>
                                        <SelectTrigger className={`${inputClass} w-28`}><SelectValue /></SelectTrigger>
                                        <SelectContent className="bg-gray-800 border-gray-700 text-white">
                                            <SelectItem value="faulty">Faulty</SelectItem>
                                            <SelectItem value="good">Good</SelectItem>
                                        </SelectContent>
                                    </Select>
                                    <Input type="number" min="1" max={max} value={l.quantity} onChange={(e) => setLines((all) => all.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)))} className={`${inputClass} w-20`} />
                                    <Button type="button" size="icon" variant="outline" className="border-red-700 text-red-300 hover:bg-red-900/30" onClick={() => setLines((all) => all.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
                                </div>
                            )
                        })}
                    </div>

                    <ShippingFields value={ship} onChange={setShip} />
                </div>
                <DialogFooter>
                    <Button variant="outline" onClick={onClose} disabled={saving} className="border-gray-700 bg-transparent text-white hover:bg-gray-800">Cancel</Button>
                    <Button onClick={submit} disabled={saving} className="bg-blue-600 hover:bg-blue-700 text-white">{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Send</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
