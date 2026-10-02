"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useToast } from "@/hooks/use-toast"
import { ArrowLeft, Building2, Edit, Loader2, MapPin, Phone, Plus, Trash2, User, Users } from "lucide-react"
import { apiCall } from "@/components/on-site/api"
import { GroupedOnSiteTickets } from "@/components/on-site/grouped-tickets"
import { BranchStockPanel } from "@/components/on-site/branch-stock-panel"
import { TransfersPanel } from "@/components/on-site/transfers-panel"

export interface ServiceCenter {
    id: string
    name: string
    code?: string | null
    address?: string | null
    city?: string | null
    state?: string | null
    pincode?: string | null
    servicePincodes: string[]
    contactName?: string | null
    contactPhone?: string | null
    status: "active" | "inactive"
    manager: { id: string; name: string; email?: string | null; phone: string; status: string } | null
    engineerCount: number
    openTickets: number
    closedTickets: number
    stock: { goodParts: number; faultyParts: number; availableUnits: number; faultyUnits: number }
}

interface ServiceCentersPanelProps {
    /** All on-site tickets the firm can see (the center detail view filters them by center). */
    requests: any[]
    onViewTicket: (request: any) => void
    /** Fired after a center is created, edited or deleted, or stock moves, so the dashboard can refresh. */
    onChanged?: () => void
    /** Firm admins manage centers; employees can look and work with stock and transfers. */
    canManage: boolean
}

const dialogClass = "sm:max-w-[620px] bg-gray-900 text-white border-gray-800 shadow-2xl max-h-[90vh] overflow-y-auto"
const inputClass = "bg-gray-800 border-gray-700 text-white"

export function ServiceCentersPanel({ requests, onViewTicket, onChanged, canManage }: ServiceCentersPanelProps) {
    const { toast } = useToast()
    const [centers, setCenters] = useState<ServiceCenter[]>([])
    const [loading, setLoading] = useState(true)
    const [editing, setEditing] = useState<ServiceCenter | "new" | null>(null)
    const [openId, setOpenId] = useState<string | null>(null)

    const load = useCallback(async () => {
        const r = await apiCall("/api/on-site/branches")
        if (r.ok) setCenters(r.data.branches || [])
        else toast({ title: "Error", description: r.error, variant: "destructive" })
        setLoading(false)
    }, [toast])

    useEffect(() => { load() }, [load])

    const changed = () => { load(); onChanged?.() }
    const open = centers.find((c) => c.id === openId) || null

    const toggleStatus = async (c: ServiceCenter) => {
        const next = c.status === "active" ? "inactive" : "active"
        if (next === "inactive" && !window.confirm(`Deactivate ${c.name}? Its manager and engineers will not be able to log in until you reactivate it.`)) return
        const r = await apiCall(`/api/on-site/branches/${c.id}`, { method: "PATCH", json: { status: next } })
        if (!r.ok) return toast({ title: "Could not update", description: r.error, variant: "destructive" })
        toast({ title: next === "active" ? "Service center reactivated" : "Service center deactivated" })
        changed()
    }

    const remove = async (c: ServiceCenter) => {
        if (!window.confirm(`Delete ${c.name} permanently? This only works for a center that never did any work.`)) return
        const r = await apiCall(`/api/on-site/branches/${c.id}`, { method: "DELETE" })
        if (!r.ok) return toast({ title: "Could not delete", description: r.error, variant: "destructive" })
        toast({ title: "Service center deleted" })
        if (openId === c.id) setOpenId(null)
        changed()
    }

    if (loading) return <div className="flex items-center gap-2 py-10 text-gray-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading service centers...</div>

    if (open) {
        return (
            <CenterDetail
                center={open}
                requests={requests.filter((r) => String(r.branchId || "") === open.id || String(r.fulfilledBy?.branchId || "") === open.id)}
                allCenters={centers}
                onBack={() => setOpenId(null)}
                onViewTicket={onViewTicket}
                onChanged={changed}
                onEdit={canManage ? () => setEditing(open) : undefined}
            />
        )
    }

    return (
        <div className="space-y-4">
            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div>
                    <h3 className="text-lg font-medium text-white flex items-center gap-2"><Building2 className="h-5 w-5 text-blue-400" /> On-site Service Centers</h3>
                    <p className="text-sm text-gray-400">Each center has its own manager login, engineers and parts stock. Send it tickets, stock it, and receive its faulty parts back.</p>
                </div>
                {canManage && <Button onClick={() => setEditing("new")} className="bg-blue-600 hover:bg-blue-700"><Plus className="mr-2 h-4 w-4" /> New Service Center</Button>}
            </div>

            {centers.length === 0 ? (
                <Card className="bg-gray-800 border-gray-700">
                    <CardContent className="py-10 text-center text-gray-400">
                        No service centers yet.{canManage ? " Create one to start routing on-site tickets to it." : ""}
                    </CardContent>
                </Card>
            ) : (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
                    {centers.map((c) => (
                        <Card key={c.id} className="bg-gray-800 border-gray-700">
                            <CardHeader className="pb-2">
                                <div className="flex items-start justify-between gap-3">
                                    <div className="min-w-0">
                                        <CardTitle className="truncate text-white">{c.name}</CardTitle>
                                        <CardDescription className="text-gray-400">
                                            {[c.code, c.city, c.pincode].filter(Boolean).join(" · ") || "No location saved"}
                                        </CardDescription>
                                    </div>
                                    <Badge className={c.status === "active" ? "bg-green-600 text-white" : "bg-gray-600 text-gray-200"}>{c.status}</Badge>
                                </div>
                            </CardHeader>
                            <CardContent className="space-y-3">
                                <div className="space-y-1 text-sm text-gray-300">
                                    {c.manager && <div className="flex items-center gap-2"><User className="h-4 w-4 text-gray-500" />{c.manager.name} <span className="text-gray-500">· {c.manager.phone}</span></div>}
                                    {c.address && <div className="flex items-start gap-2"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-gray-500" /><span className="line-clamp-2">{c.address}</span></div>}
                                    {c.servicePincodes.length > 0 && <div className="text-xs text-gray-500">Serves: {c.servicePincodes.slice(0, 8).join(", ")}{c.servicePincodes.length > 8 ? ` +${c.servicePincodes.length - 8}` : ""}</div>}
                                </div>
                                <div className="grid grid-cols-4 gap-2 text-center">
                                    {[
                                        { label: "Engineers", value: c.engineerCount, tone: "text-white" },
                                        { label: "Open", value: c.openTickets, tone: "text-blue-400" },
                                        { label: "Closed", value: c.closedTickets, tone: "text-green-400" },
                                        { label: "Faulty", value: c.stock.faultyParts + c.stock.faultyUnits, tone: c.stock.faultyParts + c.stock.faultyUnits ? "text-red-400" : "text-gray-500" },
                                    ].map((s) => (
                                        <div key={s.label} className="rounded-md bg-gray-900/50 py-1.5">
                                            <div className={`text-lg font-semibold ${s.tone}`}>{s.value}</div>
                                            <div className="text-[10px] uppercase tracking-wide text-gray-500">{s.label}</div>
                                        </div>
                                    ))}
                                </div>
                                <div className="text-xs text-gray-500">Stock: {c.stock.goodParts} good parts · {c.stock.availableUnits} replacement units</div>
                                <div className="flex flex-wrap gap-2">
                                    <Button size="sm" className="bg-blue-600 hover:bg-blue-700" onClick={() => setOpenId(c.id)}>Open</Button>
                                    {canManage && (
                                        <>
                                            <Button size="sm" variant="outline" className="border-gray-600 bg-gray-900/40 text-gray-200 hover:bg-gray-700" onClick={() => setEditing(c)}><Edit className="mr-1 h-4 w-4" />Edit</Button>
                                            <Button size="sm" variant="outline" className={c.status === "active" ? "border-amber-600 text-amber-300 hover:bg-amber-900/30" : "border-green-600 text-green-300 hover:bg-green-900/30"} onClick={() => toggleStatus(c)}>
                                                {c.status === "active" ? "Deactivate" : "Reactivate"}
                                            </Button>
                                            <Button size="sm" variant="outline" className="border-red-700 text-red-300 hover:bg-red-900/30" onClick={() => remove(c)}><Trash2 className="h-4 w-4" /></Button>
                                        </>
                                    )}
                                </div>
                            </CardContent>
                        </Card>
                    ))}
                </div>
            )}

            {editing && <CenterFormDialog center={editing === "new" ? null : editing} onClose={() => setEditing(null)} onDone={() => { setEditing(null); changed() }} />}
        </div>
    )
}

function CenterDetail({ center, requests, allCenters, onBack, onViewTicket, onChanged, onEdit }: {
    center: ServiceCenter
    requests: any[]
    allCenters: ServiceCenter[]
    onBack: () => void
    onViewTicket: (request: any) => void
    onChanged: () => void
    onEdit?: () => void
}) {
    const [engineers, setEngineers] = useState<any[] | null>(null)

    useEffect(() => {
        apiCall(`/api/firm-admin/engineers?branchId=${encodeURIComponent(center.id)}`).then((r) => setEngineers(r.ok && Array.isArray(r.data) ? r.data : []))
    }, [center.id, center.engineerCount])

    const options = useMemo(() => allCenters.filter((c) => c.status === "active").map((c) => ({ id: c.id, name: c.name })), [allCenters])

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                    <Button variant="outline" size="sm" className="border-gray-600 text-white hover:bg-gray-700 bg-transparent" onClick={onBack}><ArrowLeft className="mr-1 h-4 w-4" />All centers</Button>
                    <div>
                        <h3 className="text-lg font-medium text-white flex items-center gap-2"><Building2 className="h-5 w-5 text-blue-400" />{center.name}
                            <Badge className={center.status === "active" ? "bg-green-600 text-white" : "bg-gray-600 text-gray-200"}>{center.status}</Badge>
                        </h3>
                        <p className="text-sm text-gray-400">
                            {center.manager ? `Manager: ${center.manager.name} (${center.manager.phone})` : "No manager"}
                            {center.contactPhone ? ` · Contact: ${center.contactPhone}` : ""}
                        </p>
                    </div>
                </div>
                {onEdit && <Button size="sm" variant="outline" className="border-gray-600 bg-gray-900/40 text-gray-200 hover:bg-gray-700" onClick={onEdit}><Edit className="mr-1 h-4 w-4" />Edit center</Button>}
            </div>

            <Tabs defaultValue="tickets" className="w-full">
                <TabsList className="bg-gray-700">
                    <TabsTrigger value="tickets">Tickets ({requests.length})</TabsTrigger>
                    <TabsTrigger value="engineers">Engineers ({center.engineerCount})</TabsTrigger>
                    <TabsTrigger value="stock">Stock</TabsTrigger>
                    <TabsTrigger value="transfers">Transfers</TabsTrigger>
                </TabsList>
                <TabsContent value="tickets" className="pt-4">
                    <GroupedOnSiteTickets requests={requests} onView={onViewTicket} groupBy="engineer" emptyText="This center has no tickets yet." />
                </TabsContent>
                <TabsContent value="engineers" className="pt-4">
                    {engineers === null ? (
                        <div className="flex items-center gap-2 py-6 text-gray-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading...</div>
                    ) : engineers.length === 0 ? (
                        <Card className="bg-gray-800 border-gray-700"><CardContent className="py-8 text-center text-gray-400">No engineers at this center yet. Its manager (or you, from Manage Engineers) can enroll them.</CardContent></Card>
                    ) : (
                        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
                            {engineers.map((e) => (
                                <Card key={e._id} className="bg-gray-800 border-gray-700">
                                    <CardContent className="space-y-1 p-4">
                                        <div className="flex items-center justify-between gap-2">
                                            <div className="flex items-center gap-2 text-white"><Users className="h-4 w-4 text-green-400" />{e.name}</div>
                                            <Badge className={e.status === "active" ? "bg-green-600 text-white" : "bg-gray-600 text-gray-200"}>{e.status}</Badge>
                                        </div>
                                        <div className="flex items-center gap-2 text-sm text-gray-400"><Phone className="h-3.5 w-3.5" />{e.phone}</div>
                                        <div className="text-xs text-gray-500">{e.activeJobCount || 0} active job{e.activeJobCount === 1 ? "" : "s"}</div>
                                    </CardContent>
                                </Card>
                            ))}
                        </div>
                    )}
                </TabsContent>
                <TabsContent value="stock" className="pt-4">
                    <BranchStockPanel branchId={center.id} onChanged={onChanged} />
                </TabsContent>
                <TabsContent value="transfers" className="pt-4">
                    <TransfersPanel viewer="firm" branchId={center.id} branches={options} onChanged={onChanged} />
                </TabsContent>
            </Tabs>
        </div>
    )
}

function CenterFormDialog({ center, onClose, onDone }: { center: ServiceCenter | null; onClose: () => void; onDone: () => void }) {
    const { toast } = useToast()
    const isNew = !center
    const [saving, setSaving] = useState(false)
    const [form, setForm] = useState({
        name: center?.name ?? "",
        code: center?.code ?? "",
        address: center?.address ?? "",
        city: center?.city ?? "",
        state: center?.state ?? "",
        pincode: center?.pincode ?? "",
        servicePincodes: (center?.servicePincodes ?? []).join(", "),
        contactName: center?.contactName ?? "",
        contactPhone: center?.contactPhone ?? "",
        managerName: center?.manager?.name ?? "",
        managerPhone: center?.manager?.phone ?? "",
        managerEmail: center?.manager?.email ?? "",
        managerPassword: "",
    })
    const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }))

    const submit = async () => {
        if (!form.name.trim()) return toast({ title: "Enter the center's name", variant: "destructive" })
        if (isNew && (!form.managerName.trim() || !form.managerPhone.trim() || form.managerPassword.length < 6)) {
            return toast({ title: "Manager login incomplete", description: "Enter the manager's name, phone and a password of at least 6 characters.", variant: "destructive" })
        }
        const details = {
            name: form.name.trim(), code: form.code.trim(), address: form.address.trim(), city: form.city.trim(), state: form.state.trim(), pincode: form.pincode.trim(),
            servicePincodes: form.servicePincodes, contactName: form.contactName.trim(), contactPhone: form.contactPhone.trim(),
        }
        const manager = {
            name: form.managerName.trim(), phone: form.managerPhone.trim(), email: form.managerEmail.trim() || undefined,
            ...(form.managerPassword ? { password: form.managerPassword } : {}),
        }
        setSaving(true)
        const r = isNew
            ? await apiCall("/api/on-site/branches", { json: { ...details, manager } })
            : await apiCall(`/api/on-site/branches/${center!.id}`, { method: "PATCH", json: { ...details, manager } })
        setSaving(false)
        if (!r.ok) return toast({ title: isNew ? "Could not create the center" : "Could not save", description: r.error, variant: "destructive" })
        toast({ title: isNew ? "Service center created" : "Service center updated", description: isNew ? "Share the manager's phone and password with them so they can log in." : undefined })
        onDone()
    }

    return (
        <Dialog open onOpenChange={onClose}>
            <DialogContent className={dialogClass}>
                <DialogHeader>
                    <DialogTitle>{isNew ? "New Service Center" : `Edit ${center!.name}`}</DialogTitle>
                    <DialogDescription className="text-gray-400">A center is a branch of your on-site service with its own manager, engineers and stock.</DialogDescription>
                </DialogHeader>

                <div className="grid gap-5 py-2">
                    <div className="grid gap-3">
                        <h4 className="text-sm font-medium text-gray-300">Center details</h4>
                        <div className="grid grid-cols-3 gap-3">
                            <div className="col-span-2 grid gap-1.5"><Label className="text-gray-300">Name *</Label><Input value={form.name} onChange={set("name")} className={inputClass} placeholder="e.g. Pune Service Center" /></div>
                            <div className="grid gap-1.5"><Label className="text-gray-300">Code</Label><Input value={form.code} onChange={set("code")} className={inputClass} placeholder="PUN" /></div>
                        </div>
                        <div className="grid gap-1.5"><Label className="text-gray-300">Address</Label><Input value={form.address} onChange={set("address")} className={inputClass} /></div>
                        <div className="grid grid-cols-3 gap-3">
                            <div className="grid gap-1.5"><Label className="text-gray-300">City</Label><Input value={form.city} onChange={set("city")} className={inputClass} /></div>
                            <div className="grid gap-1.5"><Label className="text-gray-300">State</Label><Input value={form.state} onChange={set("state")} className={inputClass} /></div>
                            <div className="grid gap-1.5"><Label className="text-gray-300">Pincode</Label><Input value={form.pincode} onChange={set("pincode")} className={inputClass} /></div>
                        </div>
                        <div className="grid gap-1.5">
                            <Label className="text-gray-300">Pincodes it serves</Label>
                            <Input value={form.servicePincodes} onChange={set("servicePincodes")} className={inputClass} placeholder="411001, 411002, 411014" />
                            <span className="text-xs text-gray-500">Comma separated. Used to suggest this center when a ticket&apos;s pincode matches.</span>
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                            <div className="grid gap-1.5"><Label className="text-gray-300">Contact name</Label><Input value={form.contactName} onChange={set("contactName")} className={inputClass} /></div>
                            <div className="grid gap-1.5"><Label className="text-gray-300">Contact phone</Label><Input value={form.contactPhone} onChange={set("contactPhone")} className={inputClass} /></div>
                        </div>
                    </div>

                    <div className="grid gap-3 rounded-md border border-gray-800 bg-gray-950/40 p-4">
                        <h4 className="text-sm font-medium text-gray-300">Manager login</h4>
                        <div className="grid grid-cols-2 gap-3">
                            <div className="grid gap-1.5"><Label className="text-gray-300">Name {isNew && "*"}</Label><Input value={form.managerName} onChange={set("managerName")} className={inputClass} /></div>
                            <div className="grid gap-1.5"><Label className="text-gray-300">Phone (login) {isNew && "*"}</Label><Input value={form.managerPhone} onChange={set("managerPhone")} className={inputClass} /></div>
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                            <div className="grid gap-1.5"><Label className="text-gray-300">Email</Label><Input type="email" value={form.managerEmail} onChange={set("managerEmail")} className={inputClass} /></div>
                            <div className="grid gap-1.5">
                                <Label className="text-gray-300">{isNew ? "Password *" : "New password"}</Label>
                                <Input type="password" value={form.managerPassword} onChange={set("managerPassword")} className={inputClass} placeholder={isNew ? "At least 6 characters" : "Leave empty to keep"} autoComplete="new-password" />
                            </div>
                        </div>
                    </div>
                </div>

                <DialogFooter>
                    <Button variant="outline" onClick={onClose} disabled={saving} className="border-gray-700 bg-transparent text-white hover:bg-gray-800">Cancel</Button>
                    <Button onClick={submit} disabled={saving} className="bg-blue-600 hover:bg-blue-700 text-white">{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{isNew ? "Create" : "Save"}</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
