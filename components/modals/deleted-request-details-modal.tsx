"use client"

import { useEffect, useState } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Separator } from "@/components/ui/separator"
import { useToast } from "@/hooks/use-toast"
import { Loader2, Trash2, User, Phone, Package, Wallet, History } from "lucide-react"

import { historyDetailRows } from "./service-details-modal"

interface DeletedRequestDetailsModalProps {
    deletedLogId: string
    onClose: () => void
}

const statusColors: Record<string, string> = {
    in_for_service: "bg-blue-600",
    gone_for_service: "bg-yellow-600",
    in_house_repair: "bg-purple-600",
    back_from_service: "bg-emerald-600",
    same_day_replacement: "bg-green-600",
    rejected_for_service: "bg-red-600",
    closed: "bg-gray-500",
}

function formatStatus(status: string) {
    if (!status) return "N/A"
    return status.replace(/_/g, " ").toUpperCase()
}

function formatDate(value?: string | Date | null) {
    if (!value) return "N/A"
    const d = new Date(value)
    if (Number.isNaN(d.getTime())) return String(value)
    return d.toLocaleString()
}

function DetailsList({ details }: { details?: Record<string, any> }) {
    const rows = historyDetailRows(details)
    // The history list shows this sentence below the details; here it is one of them.
    if (typeof details?.changes === "string" && details.changes.trim() !== "") rows.push({ key: "changes", label: "Changes", text: details.changes })
    if (rows.length === 0) return null
    return (
        <div className="mt-2 space-y-1 text-xs text-gray-400 bg-gray-900/60 p-3 rounded-md border border-gray-700">
            {rows.map((row, index) => (
                <div key={`${row.key}-${index}`} className="flex gap-2">
                    <span className="text-gray-500 shrink-0">{row.label}:</span>
                    <span className="text-gray-300 break-words">
                        {row.href ? <a href={row.href} target="_blank" rel="noopener noreferrer" className="text-blue-400 hover:underline">{row.text}</a> : row.text}
                    </span>
                </div>
            ))}
        </div>
    )
}

export function DeletedRequestDetailsModal({ deletedLogId, onClose }: DeletedRequestDetailsModalProps) {
    const { toast } = useToast()
    const [loading, setLoading] = useState(true)
    const [request, setRequest] = useState<any | null>(null)

    useEffect(() => {
        let cancelled = false
        const fetchDeleted = async () => {
            setLoading(true)
            try {
                const res = await fetch(`/api/firm-admin/deleted-logs/${deletedLogId}`)
                const data = await res.json().catch(() => ({}))
                if (!res.ok) throw new Error(data.error || "Failed to load deleted request.")
                if (!cancelled) setRequest(data)
            } catch (error: any) {
                if (!cancelled) {
                    toast({ title: "Error", description: error.message || "Failed to load deleted request.", variant: "destructive" })
                    onClose()
                }
            } finally {
                if (!cancelled) setLoading(false)
            }
        }
        fetchDeleted()
        return () => { cancelled = true }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [deletedLogId])

    const sortedStatusUpdates = request?.statusUpdates
        ? [...request.statusUpdates].sort((a: any, b: any) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
        : []

    return (
        <Dialog open={true} onOpenChange={onClose}>
            <DialogContent className="sm:max-w-4xl max-h-[90vh] overflow-y-auto bg-gray-900 text-white border-gray-800">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-3">
                        <Trash2 className="h-5 w-5 text-red-400" />
                        <span>Deleted Service Request</span>
                        {request?.rmaCode && <Badge variant="outline" className="text-gray-300 border-gray-600 font-mono">{request.rmaCode}</Badge>}
                    </DialogTitle>
                    <DialogDescription className="text-gray-400">
                        {request ? (
                            <>Deleted by <span className="text-gray-200 font-medium">{request.deletedBy}</span> on {formatDate(request.deletedAt)}</>
                        ) : "Loading deletion details…"}
                    </DialogDescription>
                </DialogHeader>

                {loading ? (
                    <div className="flex justify-center items-center h-40"><Loader2 className="h-8 w-8 animate-spin text-gray-400" /></div>
                ) : !request ? (
                    <div className="text-center text-gray-500 py-10">This deleted request could not be loaded.</div>
                ) : (
                    <>
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                            <Card className="bg-gray-800 border-gray-700">
                                <CardHeader><CardTitle className="text-white text-base flex items-center gap-2"><User className="h-4 w-4 text-blue-400" /> Requester</CardTitle></CardHeader>
                                <CardContent className="space-y-2 text-sm text-gray-300">
                                    <div className="text-white font-medium">{request.requesterInfo?.name || "N/A"}</div>
                                    {request.requesterInfo?.phone && (
                                        <div className="flex items-center gap-2"><Phone className="h-3.5 w-3.5 text-green-400" /> {request.requesterInfo.phone}</div>
                                    )}
                                    <div><span className="text-gray-500">Created:</span> {formatDate(request.createdAt)} by {request.createdBy || "Unknown"}</div>
                                    <div><span className="text-gray-500">Last Updated:</span> {formatDate(request.updatedAt)}</div>
                                </CardContent>
                            </Card>

                            <Card className="bg-gray-800 border-gray-700">
                                <CardHeader><CardTitle className="text-white text-base flex items-center gap-2"><Wallet className="h-4 w-4 text-green-400" /> Billing Snapshot</CardTitle></CardHeader>
                                <CardContent className="space-y-2 text-sm text-gray-300">
                                    <div><span className="text-gray-500">Service Charge:</span> Rs. {(request.collectible?.serviceCharge ?? 0).toFixed?.(2) ?? request.collectible?.serviceCharge}</div>
                                    <div><span className="text-gray-500">Courier Charge:</span> Rs. {(request.collectible?.courierCharge ?? 0).toFixed?.(2) ?? request.collectible?.courierCharge}</div>
                                    {request.collectible?.companyBorne > 0 && <div><span className="text-gray-500">Borne by company:</span> Rs. {Number(request.collectible.companyBorne).toFixed(2)}</div>}
                                    <div><span className="text-gray-500">Amount Collected:</span> Rs. {(request.collectible?.amountCollected ?? 0).toFixed?.(2) ?? request.collectible?.amountCollected}</div>
                                    <div className="text-white font-semibold pt-1 border-t border-gray-700">Balance Due at Deletion: Rs. {(request.collectible?.balanceDue ?? 0).toFixed?.(2) ?? request.collectible?.balanceDue}</div>
                                </CardContent>
                            </Card>
                        </div>

                        <Card className="bg-gray-800 border-gray-700 mt-4">
                            <CardHeader><CardTitle className="text-white text-base flex items-center gap-2"><Package className="h-4 w-4 text-yellow-400" /> Serviced Products</CardTitle></CardHeader>
                            <CardContent className="space-y-3">
                                {(request.servicedProducts || []).length === 0 ? (
                                    <div className="text-sm text-gray-500">No products recorded.</div>
                                ) : request.servicedProducts.map((product: any, pIndex: number) => (
                                    <div key={pIndex} className="rounded-md border border-gray-700 bg-gray-900/50 p-3">
                                        <div className="text-white font-medium">{product.productName} {product.modelNo ? `(${product.modelNo})` : ""}</div>
                                        <div className="text-xs text-gray-500 mb-2">{product.companyName}</div>
                                        <div className="space-y-2">
                                            {(product.items || []).map((item: any, iIndex: number) => (
                                                <div key={iIndex} className="text-xs text-gray-300 bg-gray-950/50 rounded p-2 flex flex-wrap gap-x-4 gap-y-1">
                                                    <span><span className="text-gray-500">Serial:</span> {item.serialNumber || "N/A"}</span>
                                                    <span><span className="text-gray-500">Status:</span> {formatStatus(item.status)}</span>
                                                    <span><span className="text-gray-500">Warranty:</span> {item.inWarranty ? "In Warranty" : "Out of Warranty"}</span>
                                                    {item.problemDescription && <span className="w-full"><span className="text-gray-500">Issue:</span> {item.problemDescription}</span>}
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                ))}
                            </CardContent>
                        </Card>

                        {(request.payments || []).length > 0 && (
                            <Card className="bg-gray-800 border-gray-700 mt-4">
                                <CardHeader><CardTitle className="text-white text-base">Payments Recorded</CardTitle></CardHeader>
                                <CardContent className="space-y-2 text-sm text-gray-300">
                                    {request.payments.map((p: any, i: number) => (
                                        <div key={i} className="flex justify-between rounded-md border border-gray-700 bg-gray-900/50 p-2">
                                            <span>Rs. {Number(p.amount).toFixed(2)} ({p.paymentMode})</span>
                                            <span className="text-xs text-gray-500">{formatDate(p.collectedAt)}{p.collectedByName ? `, collected by ${p.collectedByName}` : ""}</span>
                                        </div>
                                    ))}
                                </CardContent>
                            </Card>
                        )}

                        <Card className="bg-gray-800 border-gray-700 mt-4">
                            <CardHeader>
                                <CardTitle className="text-white text-base flex items-center gap-2"><History className="h-4 w-4 text-blue-400" /> Status History (at time of deletion)</CardTitle>
                            </CardHeader>
                            <CardContent className="space-y-4">
                                {sortedStatusUpdates.length === 0 ? (
                                    <div className="text-sm text-gray-500">No status history recorded.</div>
                                ) : sortedStatusUpdates.map((log: any, index: number) => (
                                    <div key={log.id || index}>
                                        <div className="flex items-center gap-2 flex-wrap">
                                            <Badge className={statusColors[log.status] || "bg-gray-600"}>{formatStatus(log.status)}</Badge>
                                            <span className="text-sm text-gray-400">{formatDate(log.updatedAt)}</span>
                                            {log.updatedBy && <span className="text-xs text-gray-500">by {log.updatedBy}</span>}
                                        </div>
                                        <DetailsList details={log.details} />
                                        {index < sortedStatusUpdates.length - 1 && <Separator className="bg-gray-700 mt-4" />}
                                    </div>
                                ))}
                            </CardContent>
                        </Card>
                    </>
                )}
            </DialogContent>
        </Dialog>
    )
}
