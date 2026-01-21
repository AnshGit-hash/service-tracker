"use client"

import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FileText, Trash2, Plus, RefreshCw, Edit, Truck, PackageCheck, Lock } from "lucide-react";
import { CreateTransportChallanModal } from "@/components/modals/create-transport-challan-modal";
import { EditTransportChallanModal } from "@/components/modals/edit-transport-challan-modal";
import { ReceiveTransportChallanModal } from "@/components/modals/receive-transport-challan-modal";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";

export function TransportChallanView() {
    const { toast } = useToast();
    const [challans, setChallans] = useState<any[]>([]);
    const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
    const [isReceiveModalOpen, setIsReceiveModalOpen] = useState(false);
    const [editingChallan, setEditingChallan] = useState<any | null>(null);
    const [loading, setLoading] = useState(true);
    const [regeneratingId, setRegeneratingId] = useState<string | null>(null);
    const [sendingId, setSendingId] = useState<string | null>(null);
    const [isProcessing, setIsProcessing] = useState(false);
    const [progress, setProgress] = useState({ current: 0, total: 0, errors: 0 });

    const fetchChallans = async () => {
        setLoading(true);
        try {
            const res = await fetch('/api/firm-admin/transport-challans');
            if (res.ok) {
                const data = await res.json();
                setChallans(data);
            }
        } catch (error) {
            console.error("Failed to fetch challans", error);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchChallans();
    }, []);

    useEffect(() => {
        const handleBeforeUnload = (e: BeforeUnloadEvent) => {
            if (isProcessing) {
                e.preventDefault();
                e.returnValue = "Batch update in progress. Are you sure you want to leave?";
            }
        };
        window.addEventListener("beforeunload", handleBeforeUnload);
        return () => window.removeEventListener("beforeunload", handleBeforeUnload);
    }, [isProcessing]);

    const handleDelete = async (id: string) => {
        if (!confirm("Are you sure you want to delete this challan?")) return;
        try {
            const res = await fetch(`/api/firm-admin/transport-challans/${id}`, { method: 'DELETE' });
            if (res.ok) {
                toast({ title: "Deleted", description: "Challan deleted successfully." });
                fetchChallans();
            } else {
                throw new Error("Failed to delete");
            }
        } catch (error) {
            toast({ title: "Error", description: "Could not delete challan.", variant: "destructive" });
        }
    };

    const handleRegeneratePdf = async (challan: any) => {
        setRegeneratingId(challan._id);
        try {
            const res = await fetch(`/api/firm-admin/transport-challans/${challan._id}/regenerate-pdf`, { method: 'POST' });
            if (!res.ok) throw new Error("Failed to regenerate PDF");
            toast({ title: "Success", description: "PDF regenerated successfully." });
            fetchChallans();
        } catch (error) {
            toast({ title: "Error", description: "Could not generate PDF.", variant: "destructive" });
        } finally {
            setRegeneratingId(null);
        }
    };

    const handleMarkAsSent = async (challan: any) => {
        if (!confirm(`This will update ${challan.items.length} items to "Gone for Service" and trigger WhatsApp notifications for each. \n\nThis action will lock the challan.`)) return;

        setIsProcessing(true);
        setSendingId(challan._id);
        setProgress({ current: 0, total: challan.items.length, errors: 0 });
        let successCount = 0;
        let errorCount = 0;

        for (let i = 0; i < challan.items.length; i++) {
            const item = challan.items[i];
            setProgress({ current: i + 1, total: challan.items.length, errors: errorCount });

            try {
                const res = await fetch(`/api/employee/service-requests/${item.serviceRequestId}/items/${item.serialNumber}/status`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        status: "gone_for_service",
                        details: { notes: `Dispatched via Transport Challan: ${challan.challanNumber}`, challanUrl: challan.pdfUrl },
                    })
                });

                if (!res.ok) errorCount++;
                else successCount++;
            } catch (error) {
                errorCount++;
            }
            await new Promise(resolve => setTimeout(resolve, 500));
        }

        if (successCount > 0) {
            try {
                await fetch(`/api/firm-admin/transport-challans/${challan._id}/status`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ status: 'sent' })
                });
            } catch (err) {
                console.error("Failed to update challan status", err);
            }
        }

        setIsProcessing(false);
        setSendingId(null);
        toast({ title: "Batch Update Complete", description: `Successfully sent: ${successCount}. Failed: ${errorCount}. Challan is now locked.` });
        fetchChallans();
    };

    // --- MARK AS RECEIVED (UPDATED) ---
    const handleBatchReceive = async (selectedItems: any[]) => {
        setIsProcessing(true);
        setProgress({ current: 0, total: selectedItems.length, errors: 0 });

        let successCount = 0;
        let errorCount = 0;

        for (let i = 0; i < selectedItems.length; i++) {
            const item = selectedItems[i];
            setProgress({ current: i + 1, total: selectedItems.length, errors: errorCount });

            try {
                // Construct the payload based on user inputs
                const payload: any = {
                    status: "back_from_service",
                    details: {
                        notes: item.remarks || `Received back from Service Center. Action: ${item.action.replace('_', ' ')}.`,
                        challanUrl: item.challanUrl,
                        cost: item.repairCost ? `Rs. ${item.repairCost}` : undefined,
                        action: item.action
                    },
                    // Pass specific fields to the API to trigger db updates
                    repairCost: item.repairCost ? Number(item.repairCost) : 0,
                    replacementDetails: item.action === 'replaced' ? { newSerial: item.newSerialNumber } : undefined,
                    challanId: item.originChallanId // CRITICAL: Tells backend to update the Challan document
                };

                const res = await fetch(`/api/employee/service-requests/${item.serviceRequestId}/items/${item.serialNumber}/status`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });

                if (!res.ok) errorCount++;
                else successCount++;

            } catch (error) {
                errorCount++;
            }
            await new Promise(resolve => setTimeout(resolve, 500));
        }

        setIsProcessing(false);
        toast({ title: "Items Received", description: `Successfully processed ${successCount} items.` });
        fetchChallans(); // Refresh to hide the received items
    };

    return (
        <div className="space-y-6 relative">

            {isProcessing && (
                <div className="fixed inset-0 bg-black/90 z-[9999] flex flex-col items-center justify-center text-white cursor-wait">
                    <RefreshCw className="h-16 w-16 animate-spin text-blue-500 mb-6" />
                    <h3 className="text-2xl font-bold mb-2">Processing Batch Update...</h3>
                    <p className="text-gray-400 mb-8">Please do not close or refresh this window.</p>

                    <div className="w-full max-w-md space-y-2">
                        <div className="flex justify-between text-sm">
                            <span>Progress: {progress.current} / {progress.total}</span>
                            {progress.errors > 0 && <span className="text-red-400">{progress.errors} Errors</span>}
                        </div>
                        <div className="h-2 w-full bg-gray-800 rounded-full overflow-hidden">
                            <div
                                className="h-full bg-blue-500 transition-all duration-300 ease-out"
                                style={{ width: `${(progress.current / progress.total) * 100}%` }}
                            />
                        </div>
                    </div>
                </div>
            )}

            <div className="flex flex-col sm:flex-row justify-between items-center gap-4">
                <h2 className="text-2xl font-bold text-white">Transport Challans</h2>
                <div className="flex gap-2 w-full sm:w-auto">
                    <Button onClick={() => setIsReceiveModalOpen(true)} variant="outline" className="border-blue-600 text-blue-400 hover:bg-blue-900/20 w-full sm:w-auto" disabled={isProcessing}>
                        <PackageCheck className="mr-2 h-4 w-4" /> Receive Items
                    </Button>
                    <Button onClick={() => setIsCreateModalOpen(true)} className="bg-blue-600 hover:bg-blue-700 w-full sm:w-auto" disabled={isProcessing}>
                        <Plus className="mr-2 h-4 w-4" /> Create New Challan
                    </Button>
                </div>
            </div>

            <div className="border border-gray-800 rounded-md bg-gray-900/50">
                <Table>
                    <TableHeader className="bg-gray-800">
                        <TableRow className="border-gray-700 hover:bg-gray-800">
                            <TableHead className="text-gray-300">Challan No</TableHead>
                            <TableHead className="text-gray-300">Status</TableHead>
                            <TableHead className="text-gray-300">Date</TableHead>
                            <TableHead className="text-gray-300">Receiver</TableHead>
                            <TableHead className="text-gray-300 text-center">Items</TableHead>
                            <TableHead className="text-gray-300 text-right">Actions</TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {loading ? (
                            <TableRow><TableCell colSpan={6} className="text-center py-8">Loading...</TableCell></TableRow>
                        ) : challans.length === 0 ? (
                            <TableRow><TableCell colSpan={6} className="text-center py-8 text-gray-500">No challans generated yet.</TableCell></TableRow>
                        ) : (
                            challans.map((challan) => {
                                const isLocked = challan.status === 'sent' || challan.status === 'closed';
                                // Calculate pending items for badge (items not yet received)
                                const pendingCount = challan.items.filter((i: any) => !i.received).length;
                                const isFullyReceived = pendingCount === 0 && challan.status === 'sent';

                                return (
                                    <TableRow key={challan._id} className="border-gray-700 hover:bg-gray-800/50">
                                        <TableCell className="font-medium text-white">{challan.challanNumber}</TableCell>
                                        <TableCell>
                                            <Badge variant="outline" className={
                                                isFullyReceived ? "border-purple-600 text-purple-500" :
                                                    challan.status === 'sent' ? "border-green-600 text-green-500" :
                                                        challan.status === 'closed' ? "border-gray-600 text-gray-500" :
                                                            "border-blue-500 text-blue-400"
                                            }>
                                                {isFullyReceived ? 'COMPLETED' : challan.status ? challan.status.toUpperCase() : 'OPEN'}
                                            </Badge>
                                        </TableCell>
                                        <TableCell className="text-gray-400">{new Date(challan.createdAt).toLocaleDateString()}</TableCell>
                                        <TableCell className="text-white">
                                            <div className="flex flex-col">
                                                <span>{challan.serviceCenterName}</span>
                                            </div>
                                        </TableCell>
                                        <TableCell className="text-center">
                                            <Badge variant="secondary" className="bg-blue-900/30 text-blue-400 hover:bg-blue-900/50">
                                                {challan.items.length} Items
                                            </Badge>
                                        </TableCell>
                                        <TableCell className="text-right">
                                            <div className="flex justify-end gap-2">
                                                <Button
                                                    size="sm"
                                                    variant="outline"
                                                    className={`h-8 border-green-700 ${isLocked ? 'text-gray-500 border-gray-700' : 'text-green-500 hover:bg-green-900/20'}`}
                                                    onClick={() => handleMarkAsSent(challan)}
                                                    disabled={isProcessing || sendingId === challan._id || isLocked}
                                                    title={isLocked ? "Already Sent" : "Mark all items as Gone for Service"}
                                                >
                                                    {sendingId === challan._id ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : isLocked ? <Lock className="h-3.5 w-3.5" /> : <Truck className="h-3.5 w-3.5 mr-1" />}
                                                    {sendingId === challan._id ? "Sending..." : isLocked ? "Sent" : "Mark Sent"}
                                                </Button>

                                                {challan.pdfUrl ? (
                                                    <Button size="sm" variant="outline" className="h-8 border-gray-600 text-gray-300 hover:text-white" asChild>
                                                        <a href={challan.pdfUrl} target="_blank" rel="noopener noreferrer">
                                                            <FileText className="h-3.5 w-3.5" />
                                                        </a>
                                                    </Button>
                                                ) : (
                                                    <Button
                                                        size="sm"
                                                        variant="outline"
                                                        className="h-8 border-gray-600 text-yellow-500"
                                                        onClick={() => handleRegeneratePdf(challan)}
                                                        disabled={regeneratingId === challan._id || isProcessing}
                                                    >
                                                        {regeneratingId === challan._id ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : "PDF"}
                                                    </Button>
                                                )}

                                                <Button size="sm" variant="ghost" className="h-8 text-gray-400 hover:text-white hover:bg-gray-800" onClick={() => setEditingChallan(challan)} disabled={isProcessing || isLocked}>
                                                    <Edit className="h-4 w-4" />
                                                </Button>

                                                <Button size="sm" variant="ghost" className="h-8 text-red-500 hover:bg-red-900/20 hover:text-red-400" onClick={() => handleDelete(challan._id)} disabled={isProcessing || isLocked}>
                                                    <Trash2 className="h-4 w-4" />
                                                </Button>
                                            </div>
                                        </TableCell>
                                    </TableRow>
                                )
                            })
                        )}
                    </TableBody>
                </Table>
            </div>

            {isCreateModalOpen && (
                <CreateTransportChallanModal
                    onClose={() => setIsCreateModalOpen(false)}
                    onSuccess={fetchChallans}
                />
            )}

            {editingChallan && (
                <EditTransportChallanModal
                    challan={editingChallan}
                    onClose={() => setEditingChallan(null)}
                    onSuccess={fetchChallans}
                />
            )}

            {isReceiveModalOpen && (
                <ReceiveTransportChallanModal
                    sentChallans={challans.filter(c => c.status === 'sent')}
                    onClose={() => setIsReceiveModalOpen(false)}
                    onSubmit={handleBatchReceive}
                />
            )}
        </div>
    );
}