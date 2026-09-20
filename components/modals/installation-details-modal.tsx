"use client"

import { useState } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Separator } from "@/components/ui/separator"
import { useToast } from "@/hooks/use-toast"
import { FileText, Loader2, MapPin, Phone, User, Users, CheckCircle, UserPlus, Upload, Wallet } from "lucide-react"

export const installationStatusColors: Record<string, string> = {
    scheduled: "bg-blue-600",
    assigned: "bg-cyan-600",
    in_progress: "bg-purple-600",
    completed: "bg-green-600",
    cancelled: "bg-gray-600",
};

export const installationStatusLabels: Record<string, string> = {
    scheduled: "Scheduled",
    assigned: "Assigned",
    in_progress: "In Progress",
    completed: "Completed",
    cancelled: "Cancelled",
};

function formatStatus(status: string) {
    return installationStatusLabels[status] || status.replace(/_/g, " ").toUpperCase();
}

function formatDate(value?: string | Date | null) {
    if (!value) return "N/A";
    return new Date(value).toLocaleString();
}

interface InstallationDetailsModalProps {
    installation: any;
    onClose: () => void;
    onAssign?: (installation: any) => void;
    onUploadBill?: (installation: any) => void;
    onRecordPayment?: (installation: any) => void;
    onCompleted?: () => void;
}

export function InstallationDetailsModal({ installation, onClose, onAssign, onUploadBill, onRecordPayment, onCompleted }: InstallationDetailsModalProps) {
    const { toast } = useToast();
    const [completing, setCompleting] = useState(false);
    const isActive = installation.status !== "completed" && installation.status !== "cancelled";
    const totalCollected = (installation.payments || []).reduce((sum: number, p: any) => sum + (p.amount || 0), 0);
    const sortedLogs = [...(installation.logs || [])].sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());

    const handleComplete = async () => {
        if (!installation.items?.length) {
            toast({ title: "Cannot Complete", description: "Record at least one installed item first (Bill & Items).", variant: "destructive" });
            return;
        }
        setCompleting(true);
        try {
            const res = await fetch(`/api/installation/requests/${installation._id}/complete`, { method: "POST" });
            const data = await res.json().catch(() => ({}));
            if (res.ok) {
                toast({ title: "Installation Completed", description: "Warranty clock started." });
                onCompleted?.();
            } else {
                toast({ title: "Error", description: data.error || "Failed to complete installation.", variant: "destructive" });
            }
        } catch (error) {
            toast({ title: "Error", description: "Network error", variant: "destructive" });
        } finally {
            setCompleting(false);
        }
    };

    return (
        <Dialog open={true} onOpenChange={onClose}>
            <DialogContent className="sm:max-w-4xl max-h-[90vh] overflow-y-auto bg-gray-900 text-white border-gray-800">
                <DialogHeader>
                    <DialogTitle className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex items-center gap-3">
                            <span>Installation Details</span>
                            <Badge className={installationStatusColors[installation.status] || "bg-gray-600"}>
                                {formatStatus(installation.status)}
                            </Badge>
                        </div>
                    </DialogTitle>
                    <DialogDescription className="text-gray-400">
                        Full lifecycle for installation {installation.installationCode}
                    </DialogDescription>
                    {isActive && (
                        <div className="flex flex-wrap gap-2 pt-1">
                            {onAssign && (
                                <Button size="sm" variant="outline" className="border-blue-500 text-blue-400 bg-transparent hover:bg-blue-950/30" onClick={() => onAssign(installation)}>
                                    <UserPlus className="h-4 w-4 mr-1" /> {installation.assignedEngineers?.length ? "Reassign" : "Assign"}
                                </Button>
                            )}
                            {onUploadBill && (
                                <Button size="sm" variant="outline" className="border-amber-500 text-amber-400 bg-transparent hover:bg-amber-950/30" onClick={() => onUploadBill(installation)}>
                                    <Upload className="h-4 w-4 mr-1" /> Bill &amp; Items
                                </Button>
                            )}
                            {onRecordPayment && (
                                <Button size="sm" variant="outline" className="border-green-500 text-green-400 bg-transparent hover:bg-green-950/30" onClick={() => onRecordPayment(installation)}>
                                    <Wallet className="h-4 w-4 mr-1" /> Record Payment
                                </Button>
                            )}
                            {onCompleted && (
                                <Button size="sm" variant="outline" disabled={completing} className="border-emerald-500 text-emerald-400 bg-transparent hover:bg-emerald-950/30" onClick={handleComplete}>
                                    {completing ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <CheckCircle className="h-4 w-4 mr-1" />} Complete
                                </Button>
                            )}
                        </div>
                    )}
                </DialogHeader>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <Card className="bg-gray-800 border-gray-700">
                        <CardHeader><CardTitle className="text-white text-base">Customer</CardTitle></CardHeader>
                        <CardContent className="space-y-3 text-sm text-gray-300">
                            <div className="flex items-start gap-2"><User className="h-4 w-4 mt-0.5 text-blue-400 shrink-0" /><div className="text-white font-medium">{installation.customerDetails?.name || "N/A"}</div></div>
                            <div className="flex items-start gap-2"><Phone className="h-4 w-4 mt-0.5 text-green-400 shrink-0" /><div>{installation.customerDetails?.phone || "N/A"}</div></div>
                            {installation.customerDetails?.alternatePhone && (
                                <div className="flex items-start gap-2"><Phone className="h-4 w-4 mt-0.5 text-emerald-400 shrink-0" /><div>Alt: {installation.customerDetails.alternatePhone}</div></div>
                            )}
                            <div className="flex items-start gap-2"><MapPin className="h-4 w-4 mt-0.5 text-yellow-400 shrink-0" /><div>{installation.customerDetails?.address || "N/A"}</div></div>
                            <div><div className="text-gray-400">Pincode</div><div>{installation.customerDetails?.pincode || "N/A"}</div></div>
                        </CardContent>
                    </Card>

                    <Card className="bg-gray-800 border-gray-700">
                        <CardHeader><CardTitle className="text-white text-base">Assignment</CardTitle></CardHeader>
                        <CardContent className="space-y-3 text-sm text-gray-300">
                            {installation.assignedEngineers?.length > 0 ? (
                                installation.assignedEngineers.map((eng: any, i: number) => (
                                    <div key={i} className="flex items-center gap-2 text-green-400"><Users className="h-4 w-4" /> {eng.engineerName} {eng.engineerPhone ? `(${eng.engineerPhone})` : ""}</div>
                                ))
                            ) : (
                                <span className="text-yellow-500">Unassigned</span>
                            )}
                            <div><div className="text-gray-400">Warranty</div><div>{installation.warrantyMonths || 36} months from installation date</div></div>
                            <div><div className="text-gray-400">Installation Date</div><div>{formatDate(installation.installationDate)}</div></div>
                        </CardContent>
                    </Card>

                    <Card className="bg-gray-800 border-gray-700">
                        <CardHeader><CardTitle className="text-white text-base">Installed Items</CardTitle></CardHeader>
                        <CardContent className="space-y-2 text-sm text-gray-300">
                            {installation.items?.length > 0 ? installation.items.map((item: any, i: number) => (
                                <div key={i} className="rounded-md border border-gray-700 bg-gray-900/50 p-2">
                                    <div className="text-white">{item.productName} {item.model ? `(${item.model})` : ""}</div>
                                    <div className="text-xs text-gray-500">SN: {item.serialNumber}</div>
                                    {item.notes && <div className="text-xs text-gray-500">{item.notes}</div>}
                                </div>
                            )) : <div className="text-gray-500">No items recorded yet.</div>}
                            {installation.billUrl && (
                                <a href={installation.billUrl} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 text-blue-400 underline text-sm pt-1">
                                    <FileText className="h-4 w-4" /> View uploaded bill
                                </a>
                            )}
                        </CardContent>
                    </Card>

                    <Card className="bg-gray-800 border-gray-700">
                        <CardHeader><CardTitle className="text-white text-base">Payments</CardTitle></CardHeader>
                        <CardContent className="space-y-2 text-sm text-gray-300">
                            {installation.payments?.length > 0 ? installation.payments.map((p: any, i: number) => (
                                <div key={i} className="flex justify-between rounded-md border border-gray-700 bg-gray-900/50 p-2">
                                    <span>Rs. {p.amount.toFixed(2)} ({p.paymentMode})</span>
                                    <span className="text-xs text-gray-500">{formatDate(p.collectedAt)}</span>
                                </div>
                            )) : <div className="text-gray-500">No payments recorded yet.</div>}
                            <div className="text-white font-semibold pt-1 border-t border-gray-700">
                                Total Collected: Rs. {totalCollected.toFixed(2)}
                                {installation.totalCharge ? ` of Rs. ${Number(installation.totalCharge).toFixed(2)}` : ""}
                            </div>
                        </CardContent>
                    </Card>
                </div>

                <Card className="bg-gray-800 border-gray-700 mt-4">
                    <CardHeader><CardTitle className="text-white text-base">Lifecycle Timeline</CardTitle></CardHeader>
                    <CardContent className="space-y-4">
                        {sortedLogs.length === 0 ? (
                            <div className="text-sm text-gray-500">No lifecycle logs available.</div>
                        ) : sortedLogs.map((log: any, index: number) => (
                            <div key={`${log.updatedAt}-${index}`}>
                                <div className="flex items-center gap-2">
                                    <Badge className={installationStatusColors[log.status] || "bg-gray-600"}>{formatStatus(log.status)}</Badge>
                                    <span className="text-sm text-gray-400">{formatDate(log.updatedAt)}</span>
                                </div>
                                <div className="text-sm text-white mt-2">{log.notes || "No notes provided."}</div>
                                {index < sortedLogs.length - 1 && <Separator className="bg-gray-700 mt-4" />}
                            </div>
                        ))}
                    </CardContent>
                </Card>
            </DialogContent>
        </Dialog>
    );
}
