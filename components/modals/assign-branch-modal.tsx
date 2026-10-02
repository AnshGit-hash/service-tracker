"use client"

import { useEffect, useState } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Badge } from "@/components/ui/badge"
import { useToast } from "@/hooks/use-toast"
import { Building2, Loader2, Sparkles } from "lucide-react"

interface AssignBranchModalProps {
    request: any
    onClose: () => void
    onSubmit: () => void
}

interface BranchOption {
    id: string
    name: string
    code?: string | null
    pincode?: string | null
    city?: string | null
    servicePincodes?: string[]
}

const FIRM_VALUE = "__firm__"

/** Sends an on-site ticket to a service center (or takes it back to the firm). */
export function AssignBranchModal({ request, onClose, onSubmit }: AssignBranchModalProps) {
    const { toast } = useToast()
    const [loading, setLoading] = useState(false)
    const [fetching, setFetching] = useState(true)
    const [branches, setBranches] = useState<BranchOption[]>([])
    const [suggestions, setSuggestions] = useState<Record<string, string>>({})
    const [selected, setSelected] = useState<string>(request.branchId ? String(request.branchId) : "")
    const [notes, setNotes] = useState("")

    const pincode = request.customerDetails?.pincode as string | undefined
    const hasEngineer = request.assignedEngineerName && request.assignedEngineerName !== "Unassigned"
    const currentBranchId = request.branchId ? String(request.branchId) : ""

    useEffect(() => {
        let cancelled = false
        const load = async () => {
            try {
                const res = await fetch(`/api/on-site/branches/options${pincode ? `?pincode=${encodeURIComponent(pincode)}` : ""}`)
                const data = await res.json().catch(() => ({}))
                if (cancelled) return
                if (!res.ok) {
                    toast({ title: "Error", description: data.error || "Failed to load service centers.", variant: "destructive" })
                    return
                }
                setBranches(data.branches || [])
                setSuggestions(Object.fromEntries((data.suggestions || []).map((s: any) => [String(s.branchId), s.reason])))
            } catch {
                if (!cancelled) toast({ title: "Error", description: "Network error loading service centers.", variant: "destructive" })
            } finally {
                if (!cancelled) setFetching(false)
            }
        }
        load()
        return () => { cancelled = true }
    }, [pincode, toast])

    const suggested = branches.filter((b) => suggestions[b.id])
    const changed = (selected === FIRM_VALUE ? "" : selected) !== currentBranchId

    const submit = async () => {
        if (!selected) {
            toast({ title: "Choose a service center", description: "Pick a center, or choose the firm to keep it in-house.", variant: "destructive" })
            return
        }
        setLoading(true)
        try {
            const res = await fetch(`/api/on-site/requests/${request._id}/branch`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ branchId: selected === FIRM_VALUE ? null : selected, notes: notes.trim() || undefined }),
            })
            const data = await res.json().catch(() => ({}))
            if (!res.ok) {
                toast({ title: "Error", description: data.error || "Could not change the service center.", variant: "destructive" })
                return
            }
            toast({ title: data.changed === false ? "No change" : "Service center updated", description: data.message })
            onSubmit()
        } catch {
            toast({ title: "Error", description: "Network error", variant: "destructive" })
        } finally {
            setLoading(false)
        }
    }

    return (
        <Dialog open onOpenChange={onClose}>
            <DialogContent className="sm:max-w-[520px] bg-gray-900 text-white border-gray-800 shadow-2xl">
                <DialogHeader>
                    <DialogTitle className="text-xl text-white flex items-center gap-2"><Building2 className="h-5 w-5 text-blue-400" /> Service Center</DialogTitle>
                    <DialogDescription>
                        <span className="text-gray-400">
                            Choose which on-site service center handles ticket <strong className="text-white">{request.ticketId}</strong>
                            {pincode ? <> (customer pincode <strong className="text-white">{pincode}</strong>)</> : null}.
                            The center&apos;s manager is notified and picks one of their engineers.
                        </span>
                    </DialogDescription>
                </DialogHeader>

                <div className="grid gap-4 py-2">
                    {suggested.length > 0 && (
                        <div className="rounded-md border border-blue-800/60 bg-blue-950/30 p-3 space-y-2">
                            <div className="flex items-center gap-2 text-sm text-blue-300"><Sparkles className="h-4 w-4" /> Suggested for this pincode</div>
                            <div className="flex flex-wrap gap-2">
                                {suggested.map((b) => (
                                    <button
                                        key={b.id}
                                        type="button"
                                        onClick={() => setSelected(b.id)}
                                        className={`rounded-md border px-3 py-1.5 text-left text-sm transition-colors ${selected === b.id ? "border-blue-500 bg-blue-600/30" : "border-gray-700 bg-gray-800 hover:bg-gray-700"}`}
                                    >
                                        <div className="text-white">{b.name}</div>
                                        <div className="text-xs text-gray-400">{suggestions[b.id]}</div>
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}

                    <div className="grid gap-2">
                        <Label className="text-gray-300">Service center</Label>
                        {fetching ? (
                            <div className="flex items-center text-sm text-gray-500"><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading service centers...</div>
                        ) : (
                            <Select value={selected} onValueChange={setSelected}>
                                <SelectTrigger className="bg-gray-800 border-gray-700 text-white"><SelectValue placeholder="Choose a service center" /></SelectTrigger>
                                <SelectContent className="bg-gray-800 border-gray-700 text-white">
                                    <SelectItem value={FIRM_VALUE}>Firm — handled by our own engineers</SelectItem>
                                    {branches.map((b) => (
                                        <SelectItem key={b.id} value={b.id}>
                                            {b.name}{b.city ? ` — ${b.city}` : ""}{b.pincode ? ` ${b.pincode}` : ""}{suggestions[b.id] ? "  ★" : ""}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        )}
                        {!fetching && branches.length === 0 && (
                            <p className="text-xs text-yellow-500">No active service centers yet. Create one in the Service Centers tab first.</p>
                        )}
                    </div>

                    {changed && hasEngineer && (
                        <div className="flex items-start gap-2 rounded-md border border-yellow-700/60 bg-yellow-950/20 p-3 text-sm text-yellow-200">
                            <Badge className="bg-yellow-600 text-white shrink-0">Heads up</Badge>
                            <span>{request.assignedEngineerName} is assigned to this ticket. Changing the center removes the engineer, and the new center assigns their own.</span>
                        </div>
                    )}

                    <div className="grid gap-2">
                        <Label className="text-gray-300">Note for the center (optional)</Label>
                        <Textarea
                            value={notes}
                            onChange={(e) => setNotes(e.target.value)}
                            placeholder="Anything the center should know..."
                            className="bg-gray-800 border-gray-700 text-white placeholder:text-gray-500 min-h-[80px]"
                        />
                    </div>
                </div>

                <DialogFooter>
                    <Button variant="outline" onClick={onClose} disabled={loading} className="border-gray-700 bg-transparent text-white hover:bg-gray-800">Cancel</Button>
                    <Button onClick={submit} disabled={loading || !selected || !changed} className="bg-blue-600 hover:bg-blue-700 text-white">
                        {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                        Save
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
