"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useToast } from "@/hooks/use-toast"
import { AlertTriangle, Loader2, Package, Plus, Search, SlidersHorizontal, Trash2 } from "lucide-react"
import { apiCall, shortDateTime } from "@/components/on-site/api"

interface BranchStockPanelProps {
    /** Firm staff pick a center; a center's manager leaves this out (the server uses their own). */
    branchId?: string
    /** Called after anything that changes stock, so a parent can refresh its counters. */
    onChanged?: () => void
}

interface PartRow { id: string; name: string; sku: string; goodQty: number; faultyQty: number; lowStockAt: number | null; lowStock: boolean; updatedAt: string }
interface UnitRow { id: string; productName: string; modelNo: string; companyName: string; serialNumber: string; status: "available" | "used" | "faulty" | "returned"; usedInTicket: string | null; usedByCustomerName: string | null; faultyFromTicket: string | null; returnedOnTransfer: string | null; addedAt: string }
interface MovementRow { id: string; kind: "part" | "unit"; name: string; serialNumber?: string; type: string; goodDelta: number; faultyDelta: number; ticketId?: string | null; note?: string; byName: string; createdAt: string }

const UNIT_STATUS_STYLE: Record<string, string> = {
    available: "bg-green-700 text-white",
    used: "bg-blue-700 text-white",
    faulty: "bg-red-700 text-white",
    returned: "bg-gray-600 text-white",
}

const MOVEMENT_LABEL: Record<string, string> = {
    received_from_firm: "Received from firm",
    added: "Added",
    adjusted: "Adjusted",
    issued: "Issued to a ticket",
    restocked: "Put back (request cancelled)",
    faulty_collected: "Faulty part collected",
    returned_to_firm: "Sent back to firm",
    transfer_cancelled: "Transfer cancelled",
    unit_reserved: "Unit set aside (DOA)",
    unit_released: "Unit released",
    unit_faulty: "Dead unit received",
}

const delta = (n: number) => (n > 0 ? `+${n}` : String(n))

export function BranchStockPanel({ branchId, onChanged }: BranchStockPanelProps) {
    const { toast } = useToast()
    const q = branchId ? `branchId=${encodeURIComponent(branchId)}` : ""
    const withQ = (path: string, extra = "") => `${path}${[q, extra].filter(Boolean).length ? `?${[q, extra].filter(Boolean).join("&")}` : ""}`

    const [parts, setParts] = useState<PartRow[]>([])
    const [units, setUnits] = useState<UnitRow[]>([])
    const [movements, setMovements] = useState<MovementRow[]>([])
    const [loading, setLoading] = useState(true)
    const [search, setSearch] = useState("")
    const [unitFilter, setUnitFilter] = useState("all")
    const [addingPart, setAddingPart] = useState(false)
    const [addingUnit, setAddingUnit] = useState(false)
    const [adjusting, setAdjusting] = useState<PartRow | null>(null)

    const load = useCallback(async () => {
        const [p, u, m] = await Promise.all([
            apiCall(withQ("/api/on-site/branch-stock/parts")),
            apiCall(withQ("/api/on-site/branch-stock/units")),
            apiCall(withQ("/api/on-site/branch-stock/movements", "limit=100")),
        ])
        if (p.ok) setParts(p.data.parts || [])
        else toast({ title: "Error", description: p.error, variant: "destructive" })
        if (u.ok) setUnits(u.data.units || [])
        if (m.ok) setMovements(m.data.movements || [])
        setLoading(false)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [branchId, toast])

    useEffect(() => { setLoading(true); load() }, [load])

    const changed = () => { load(); onChanged?.() }

    const lowered = search.trim().toLowerCase()
    const shownParts = useMemo(() => parts.filter((p) => !lowered || p.name.toLowerCase().includes(lowered) || p.sku?.toLowerCase().includes(lowered)), [parts, lowered])
    const shownUnits = useMemo(
        () => units.filter((u) => (unitFilter === "all" || u.status === unitFilter) && (!lowered || u.serialNumber.toLowerCase().includes(lowered) || u.productName.toLowerCase().includes(lowered))),
        [units, unitFilter, lowered]
    )
    const totals = useMemo(() => ({
        good: parts.reduce((n, p) => n + p.goodQty, 0),
        faulty: parts.reduce((n, p) => n + p.faultyQty, 0),
        available: units.filter((u) => u.status === "available").length,
        faultyUnits: units.filter((u) => u.status === "faulty").length,
    }), [parts, units])

    const removePart = async (part: PartRow) => {
        if (!window.confirm(`Remove "${part.name}" from the list?`)) return
        const r = await apiCall(withQ(`/api/on-site/branch-stock/parts/${part.id}`), { method: "DELETE" })
        if (!r.ok) return toast({ title: "Could not remove", description: r.error, variant: "destructive" })
        toast({ title: "Part removed" })
        changed()
    }

    const removeUnit = async (unit: UnitRow) => {
        if (!window.confirm(`Remove unit ${unit.serialNumber}?`)) return
        const r = await apiCall(withQ(`/api/on-site/branch-stock/units/${unit.id}`), { method: "DELETE" })
        if (!r.ok) return toast({ title: "Could not remove", description: r.error, variant: "destructive" })
        toast({ title: "Unit removed" })
        changed()
    }

    if (loading) {
        return <div className="flex items-center gap-2 py-10 text-gray-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading stock...</div>
    }

    return (
        <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                {[
                    { label: "Good parts", value: totals.good, tone: "text-green-400" },
                    { label: "Faulty parts", value: totals.faulty, tone: totals.faulty ? "text-red-400" : "text-gray-300" },
                    { label: "Replacement units", value: totals.available, tone: "text-blue-400" },
                    { label: "Dead units", value: totals.faultyUnits, tone: totals.faultyUnits ? "text-red-400" : "text-gray-300" },
                ].map((s) => (
                    <Card key={s.label} className="bg-gray-800 border-gray-700">
                        <CardContent className="p-4">
                            <div className="text-xs text-gray-400">{s.label}</div>
                            <div className={`text-2xl font-bold ${s.tone}`}>{s.value}</div>
                        </CardContent>
                    </Card>
                ))}
            </div>

            <Tabs defaultValue="parts" className="w-full">
                <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                    <TabsList className="bg-gray-700">
                        <TabsTrigger value="parts">Spare Parts</TabsTrigger>
                        <TabsTrigger value="units">Replacement Units</TabsTrigger>
                        <TabsTrigger value="history">History</TabsTrigger>
                    </TabsList>
                    <div className="relative md:w-72">
                        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                        <Input placeholder="Search name or serial..." value={search} onChange={(e) => setSearch(e.target.value)} className="pl-10 bg-gray-800 border-gray-600 text-white" />
                    </div>
                </div>

                <TabsContent value="parts" className="space-y-3 pt-3">
                    <div className="flex items-center justify-between">
                        <p className="text-sm text-gray-400">Parts on the shelf. Faulty parts collected from jobs wait here until they are sent back to the firm.</p>
                        <Button onClick={() => setAddingPart(true)} className="bg-green-600 hover:bg-green-700"><Plus className="mr-2 h-4 w-4" /> Add Part</Button>
                    </div>
                    <Card className="bg-gray-800 border-gray-700">
                        <CardContent className="overflow-x-auto p-0">
                            <Table>
                                <TableHeader>
                                    <TableRow className="border-gray-700">
                                        <TableHead className="text-white">Part</TableHead>
                                        <TableHead className="text-white text-right">Good</TableHead>
                                        <TableHead className="text-white text-right">Faulty</TableHead>
                                        <TableHead className="text-white">Updated</TableHead>
                                        <TableHead className="text-white text-right">Actions</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {shownParts.map((p) => (
                                        <TableRow key={p.id} className="border-gray-700">
                                            <TableCell className="text-gray-200">
                                                <div className="flex items-center gap-2">
                                                    <Package className="h-4 w-4 text-gray-500" />
                                                    <span>{p.name}</span>
                                                    {p.lowStock && <Badge className="bg-amber-600 text-white text-[10px] flex items-center gap-1"><AlertTriangle className="h-3 w-3" />Low</Badge>}
                                                </div>
                                                {p.sku && <div className="pl-6 text-xs text-gray-500">{p.sku}</div>}
                                            </TableCell>
                                            <TableCell className="text-right text-green-400 font-medium">{p.goodQty}</TableCell>
                                            <TableCell className={`text-right font-medium ${p.faultyQty ? "text-red-400" : "text-gray-500"}`}>{p.faultyQty}</TableCell>
                                            <TableCell className="text-xs text-gray-500">{shortDateTime(p.updatedAt)}</TableCell>
                                            <TableCell className="text-right">
                                                <div className="flex justify-end gap-2">
                                                    <Button size="sm" variant="outline" className="border-gray-600 text-white hover:bg-gray-700" onClick={() => setAdjusting(p)}><SlidersHorizontal className="mr-1 h-4 w-4" />Adjust</Button>
                                                    {p.goodQty === 0 && p.faultyQty === 0 && (
                                                        <Button size="sm" variant="outline" className="border-red-700 text-red-300 hover:bg-red-900/30" onClick={() => removePart(p)}><Trash2 className="h-4 w-4" /></Button>
                                                    )}
                                                </div>
                                            </TableCell>
                                        </TableRow>
                                    ))}
                                    {shownParts.length === 0 && <TableRow><TableCell colSpan={5} className="py-8 text-center text-gray-500">{parts.length === 0 ? "No parts yet. Add stock you hold, or wait for a transfer from the firm." : "No parts match your search."}</TableCell></TableRow>}
                                </TableBody>
                            </Table>
                        </CardContent>
                    </Card>
                </TabsContent>

                <TabsContent value="units" className="space-y-3 pt-3">
                    <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                        <p className="text-sm text-gray-400">Serial-numbered units. These are what the engineer hands over when a product is declared dead on arrival.</p>
                        <div className="flex gap-2">
                            <Select value={unitFilter} onValueChange={setUnitFilter}>
                                <SelectTrigger className="w-36 bg-gray-800 border-gray-600 text-white"><SelectValue /></SelectTrigger>
                                <SelectContent className="bg-gray-800 border-gray-600 text-white">
                                    <SelectItem value="all">All</SelectItem>
                                    <SelectItem value="available">Available</SelectItem>
                                    <SelectItem value="used">Handed over</SelectItem>
                                    <SelectItem value="faulty">Dead units</SelectItem>
                                    <SelectItem value="returned">Sent back</SelectItem>
                                </SelectContent>
                            </Select>
                            <Button onClick={() => setAddingUnit(true)} className="bg-green-600 hover:bg-green-700"><Plus className="mr-2 h-4 w-4" /> Add Unit</Button>
                        </div>
                    </div>
                    <Card className="bg-gray-800 border-gray-700">
                        <CardContent className="overflow-x-auto p-0">
                            <Table>
                                <TableHeader>
                                    <TableRow className="border-gray-700">
                                        <TableHead className="text-white">Product</TableHead>
                                        <TableHead className="text-white">Serial</TableHead>
                                        <TableHead className="text-white">Status</TableHead>
                                        <TableHead className="text-white">Details</TableHead>
                                        <TableHead className="text-white text-right">Actions</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {shownUnits.map((u) => (
                                        <TableRow key={u.id} className="border-gray-700">
                                            <TableCell className="text-gray-200">
                                                <div>{u.productName}</div>
                                                {(u.modelNo || u.companyName) && <div className="text-xs text-gray-500">{[u.companyName, u.modelNo].filter(Boolean).join(" · ")}</div>}
                                            </TableCell>
                                            <TableCell className="font-mono text-gray-300">{u.serialNumber}</TableCell>
                                            <TableCell><Badge className={UNIT_STATUS_STYLE[u.status]}>{u.status === "used" ? "handed over" : u.status === "faulty" ? "dead" : u.status === "returned" ? "sent back" : u.status}</Badge></TableCell>
                                            <TableCell className="text-xs text-gray-400">
                                                {u.status === "used" && <>Ticket {u.usedInTicket || "—"}{u.usedByCustomerName ? ` · ${u.usedByCustomerName}` : ""}</>}
                                                {u.status === "faulty" && <>From ticket {u.faultyFromTicket || "—"}</>}
                                                {u.status === "returned" && <>Transfer {u.returnedOnTransfer || "—"}</>}
                                                {u.status === "available" && <>Added {shortDateTime(u.addedAt)}</>}
                                            </TableCell>
                                            <TableCell className="text-right">
                                                {u.status === "available" && (
                                                    <Button size="sm" variant="outline" className="border-red-700 text-red-300 hover:bg-red-900/30" onClick={() => removeUnit(u)}><Trash2 className="h-4 w-4" /></Button>
                                                )}
                                            </TableCell>
                                        </TableRow>
                                    ))}
                                    {shownUnits.length === 0 && <TableRow><TableCell colSpan={5} className="py-8 text-center text-gray-500">{units.length === 0 ? "No replacement units yet." : "No units match."}</TableCell></TableRow>}
                                </TableBody>
                            </Table>
                        </CardContent>
                    </Card>
                </TabsContent>

                <TabsContent value="history" className="pt-3">
                    <Card className="bg-gray-800 border-gray-700">
                        <CardContent className="overflow-x-auto p-0">
                            <Table>
                                <TableHeader>
                                    <TableRow className="border-gray-700">
                                        <TableHead className="text-white">When</TableHead>
                                        <TableHead className="text-white">Item</TableHead>
                                        <TableHead className="text-white">What happened</TableHead>
                                        <TableHead className="text-white text-right">Good</TableHead>
                                        <TableHead className="text-white text-right">Faulty</TableHead>
                                        <TableHead className="text-white">By</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {movements.map((m) => (
                                        <TableRow key={m.id} className="border-gray-700">
                                            <TableCell className="whitespace-nowrap text-xs text-gray-400">{shortDateTime(m.createdAt)}</TableCell>
                                            <TableCell className="text-gray-200">
                                                {m.name}
                                                {m.serialNumber && <div className="font-mono text-xs text-gray-500">{m.serialNumber}</div>}
                                            </TableCell>
                                            <TableCell className="text-gray-300">
                                                {MOVEMENT_LABEL[m.type] || m.type}
                                                {m.ticketId && <span className="text-xs text-gray-500"> · {m.ticketId}</span>}
                                                {m.note && <div className="text-xs text-gray-500">{m.note}</div>}
                                            </TableCell>
                                            <TableCell className={`text-right ${m.goodDelta > 0 ? "text-green-400" : m.goodDelta < 0 ? "text-red-400" : "text-gray-600"}`}>{m.goodDelta ? delta(m.goodDelta) : "·"}</TableCell>
                                            <TableCell className={`text-right ${m.faultyDelta > 0 ? "text-amber-400" : m.faultyDelta < 0 ? "text-green-400" : "text-gray-600"}`}>{m.faultyDelta ? delta(m.faultyDelta) : "·"}</TableCell>
                                            <TableCell className="text-xs text-gray-400">{m.byName}</TableCell>
                                        </TableRow>
                                    ))}
                                    {movements.length === 0 && <TableRow><TableCell colSpan={6} className="py-8 text-center text-gray-500">No stock movements yet.</TableCell></TableRow>}
                                </TableBody>
                            </Table>
                        </CardContent>
                    </Card>
                </TabsContent>
            </Tabs>

            {addingPart && <AddPartDialog branchId={branchId} onClose={() => setAddingPart(false)} onDone={() => { setAddingPart(false); changed() }} />}
            {addingUnit && <AddUnitDialog branchId={branchId} onClose={() => setAddingUnit(false)} onDone={() => { setAddingUnit(false); changed() }} />}
            {adjusting && <AdjustDialog branchId={branchId} part={adjusting} onClose={() => setAdjusting(null)} onDone={() => { setAdjusting(null); changed() }} />}
        </div>
    )
}

const dialogClass = "sm:max-w-[480px] bg-gray-900 text-white border-gray-800 shadow-2xl"
const inputClass = "bg-gray-800 border-gray-700 text-white"

function AddPartDialog({ branchId, onClose, onDone }: { branchId?: string; onClose: () => void; onDone: () => void }) {
    const { toast } = useToast()
    const [saving, setSaving] = useState(false)
    const [form, setForm] = useState({ name: "", goodQty: "", faultyQty: "", sku: "", lowStockAt: "", note: "" })
    const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm((f) => ({ ...f, [k]: e.target.value }))

    const submit = async () => {
        if (!form.name.trim()) return toast({ title: "Enter the part name", variant: "destructive" })
        setSaving(true)
        const r = await apiCall("/api/on-site/branch-stock/parts", {
            json: {
                branchId, name: form.name.trim(), sku: form.sku.trim() || undefined, note: form.note.trim() || undefined,
                goodQty: form.goodQty ? Number(form.goodQty) : 0, faultyQty: form.faultyQty ? Number(form.faultyQty) : 0,
                lowStockAt: form.lowStockAt ? Number(form.lowStockAt) : undefined,
            },
        })
        setSaving(false)
        if (!r.ok) return toast({ title: "Could not add the part", description: r.error, variant: "destructive" })
        toast({ title: "Part added" })
        onDone()
    }

    return (
        <Dialog open onOpenChange={onClose}>
            <DialogContent className={dialogClass}>
                <DialogHeader>
                    <DialogTitle>Add Spare Part</DialogTitle>
                    <DialogDescription className="text-gray-400">Adding a name that already exists tops up its quantity.</DialogDescription>
                </DialogHeader>
                <div className="grid gap-3 py-2">
                    <div className="grid gap-1.5"><Label className="text-gray-300">Part name *</Label><Input value={form.name} onChange={set("name")} className={inputClass} placeholder="e.g. Main board" /></div>
                    <div className="grid grid-cols-2 gap-3">
                        <div className="grid gap-1.5"><Label className="text-gray-300">Good quantity</Label><Input type="number" min="0" value={form.goodQty} onChange={set("goodQty")} className={inputClass} /></div>
                        <div className="grid gap-1.5"><Label className="text-gray-300">Faulty quantity</Label><Input type="number" min="0" value={form.faultyQty} onChange={set("faultyQty")} className={inputClass} /></div>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                        <div className="grid gap-1.5"><Label className="text-gray-300">SKU (optional)</Label><Input value={form.sku} onChange={set("sku")} className={inputClass} /></div>
                        <div className="grid gap-1.5"><Label className="text-gray-300">Warn when below</Label><Input type="number" min="0" value={form.lowStockAt} onChange={set("lowStockAt")} className={inputClass} /></div>
                    </div>
                    <div className="grid gap-1.5"><Label className="text-gray-300">Note (optional)</Label><Textarea value={form.note} onChange={set("note")} className={`${inputClass} min-h-[60px]`} placeholder="e.g. bought locally" /></div>
                </div>
                <DialogFooter>
                    <Button variant="outline" onClick={onClose} disabled={saving} className="border-gray-700 bg-transparent text-white hover:bg-gray-800">Cancel</Button>
                    <Button onClick={submit} disabled={saving} className="bg-green-600 hover:bg-green-700 text-white">{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Add</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}

function AddUnitDialog({ branchId, onClose, onDone }: { branchId?: string; onClose: () => void; onDone: () => void }) {
    const { toast } = useToast()
    const [saving, setSaving] = useState(false)
    const [form, setForm] = useState({ productName: "", serialNumber: "", modelNo: "", companyName: "" })
    const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }))

    const submit = async () => {
        if (!form.productName.trim() || !form.serialNumber.trim()) return toast({ title: "Product and serial number are required", variant: "destructive" })
        setSaving(true)
        const r = await apiCall("/api/on-site/branch-stock/units", { json: { branchId, ...form } })
        setSaving(false)
        if (!r.ok) return toast({ title: "Could not add the unit", description: r.error, variant: "destructive" })
        toast({ title: "Unit added" })
        onDone()
    }

    return (
        <Dialog open onOpenChange={onClose}>
            <DialogContent className={dialogClass}>
                <DialogHeader>
                    <DialogTitle>Add Replacement Unit</DialogTitle>
                    <DialogDescription className="text-gray-400">A whole product held for dead-on-arrival swaps.</DialogDescription>
                </DialogHeader>
                <div className="grid gap-3 py-2">
                    <div className="grid gap-1.5"><Label className="text-gray-300">Product *</Label><Input value={form.productName} onChange={set("productName")} className={inputClass} /></div>
                    <div className="grid gap-1.5"><Label className="text-gray-300">Serial number *</Label><Input value={form.serialNumber} onChange={set("serialNumber")} className={`${inputClass} font-mono`} /></div>
                    <div className="grid grid-cols-2 gap-3">
                        <div className="grid gap-1.5"><Label className="text-gray-300">Model</Label><Input value={form.modelNo} onChange={set("modelNo")} className={inputClass} /></div>
                        <div className="grid gap-1.5"><Label className="text-gray-300">Company</Label><Input value={form.companyName} onChange={set("companyName")} className={inputClass} /></div>
                    </div>
                </div>
                <DialogFooter>
                    <Button variant="outline" onClick={onClose} disabled={saving} className="border-gray-700 bg-transparent text-white hover:bg-gray-800">Cancel</Button>
                    <Button onClick={submit} disabled={saving} className="bg-green-600 hover:bg-green-700 text-white">{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Add</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}

function AdjustDialog({ branchId, part, onClose, onDone }: { branchId?: string; part: PartRow; onClose: () => void; onDone: () => void }) {
    const { toast } = useToast()
    const [saving, setSaving] = useState(false)
    const [good, setGood] = useState(String(part.goodQty))
    const [faulty, setFaulty] = useState(String(part.faultyQty))
    const [note, setNote] = useState("")

    const goodDelta = (Number(good) || 0) - part.goodQty
    const faultyDelta = (Number(faulty) || 0) - part.faultyQty

    const submit = async () => {
        if (!note.trim()) return toast({ title: "Say why", description: "A short note is required for every correction.", variant: "destructive" })
        if (!goodDelta && !faultyDelta) return toast({ title: "Nothing changed" })
        setSaving(true)
        const r = await apiCall(`/api/on-site/branch-stock/parts/${part.id}/adjust`, { json: { branchId, goodDelta, faultyDelta, note: note.trim() } })
        setSaving(false)
        if (!r.ok) return toast({ title: "Could not adjust", description: r.error, variant: "destructive" })
        toast({ title: "Stock adjusted" })
        onDone()
    }

    return (
        <Dialog open onOpenChange={onClose}>
            <DialogContent className={dialogClass}>
                <DialogHeader>
                    <DialogTitle>Adjust {part.name}</DialogTitle>
                    <DialogDescription className="text-gray-400">Set the counts to what is really on the shelf. The change is logged.</DialogDescription>
                </DialogHeader>
                <div className="grid gap-3 py-2">
                    <div className="grid grid-cols-2 gap-3">
                        <div className="grid gap-1.5">
                            <Label className="text-gray-300">Good</Label>
                            <Input type="number" min="0" value={good} onChange={(e) => setGood(e.target.value)} className={inputClass} />
                            {goodDelta !== 0 && <span className={`text-xs ${goodDelta > 0 ? "text-green-400" : "text-red-400"}`}>{delta(goodDelta)}</span>}
                        </div>
                        <div className="grid gap-1.5">
                            <Label className="text-gray-300">Faulty</Label>
                            <Input type="number" min="0" value={faulty} onChange={(e) => setFaulty(e.target.value)} className={inputClass} />
                            {faultyDelta !== 0 && <span className={`text-xs ${faultyDelta > 0 ? "text-amber-400" : "text-green-400"}`}>{delta(faultyDelta)}</span>}
                        </div>
                    </div>
                    <div className="grid gap-1.5"><Label className="text-gray-300">Reason *</Label><Textarea value={note} onChange={(e) => setNote(e.target.value)} className={`${inputClass} min-h-[60px]`} placeholder="e.g. stock count correction" /></div>
                </div>
                <DialogFooter>
                    <Button variant="outline" onClick={onClose} disabled={saving} className="border-gray-700 bg-transparent text-white hover:bg-gray-800">Cancel</Button>
                    <Button onClick={submit} disabled={saving} className="bg-blue-600 hover:bg-blue-700 text-white">{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
