"use client"

import { useState, useEffect, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"; // Imported Tabs
import { FileText, Trash2, Plus, RefreshCw, Edit, Truck, PackageCheck, Lock, History, ArrowDownLeft, Search, Eye, Download } from "lucide-react";
import { CreateTransportChallanModal } from "@/components/modals/create-transport-challan-modal";
import { EditTransportChallanModal } from "@/components/modals/edit-transport-challan-modal";
import { ReceiveTransportChallanModal } from "@/components/modals/receive-transport-challan-modal";
import { MarkSentTransportChallanModal } from "@/components/modals/mark-sent-transport-challan-modal";
import { TransportChallanDetailsModal } from "@/components/modals/transport-challan-details-modal";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { useAuth } from "@/components/auth-provider";
import { Gated, useWriteGate } from "@/components/entitlements";
import { exportTransportChallansToXlsx } from "@/lib/export-transport-challans";
import { isDateInRange } from "@/lib/export-workbook";
import { isFirmAdminRole } from "@/lib/auth/roles"

interface TransportChallanViewProps {
    /** Called after a challan is created, edited, deleted, sent, received or has a receive reversed: the units on it have moved on their service requests. */
    onChanged?: () => void;
}

export function TransportChallanView({ onChanged }: TransportChallanViewProps = {}) {
    const { toast } = useToast();
    const { user } = useAuth();
    const gate = useWriteGate();
    const readOnly = gate().disabled;
    const [challans, setChallans] = useState<any[]>([]);
    const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
    const [isReceiveModalOpen, setIsReceiveModalOpen] = useState(false);
    const [editingChallan, setEditingChallan] = useState<any | null>(null);
    const [viewingChallan, setViewingChallan] = useState<any | null>(null);
    const [markingSentChallan, setMarkingSentChallan] = useState<any | null>(null);
    const [loading, setLoading] = useState(true);
    const [regeneratingId, setRegeneratingId] = useState<string | null>(null);
    const [sendingId, setSendingId] = useState<string | null>(null);
    const [isProcessing, setIsProcessing] = useState(false);
    const [challanSearchTerm, setChallanSearchTerm] = useState("");
    const [historySearchTerm, setHistorySearchTerm] = useState("");
    const [dateFrom, setDateFrom] = useState("");
    const [dateTo, setDateTo] = useState("");

    // --- FETCH DATA ---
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
                e.returnValue = "Processing updates. Are you sure you want to leave?";
            }
        };
        window.addEventListener("beforeunload", handleBeforeUnload);
        return () => window.removeEventListener("beforeunload", handleBeforeUnload);
    }, [isProcessing]);

    // --- DERIVED STATE: RECEIVED HISTORY ---
    const receivedHistory = useMemo(() => {
        const history: any[] = [];
        
        challans.forEach(challan => {
            challan.items.forEach((item: any) => {
                if (item.received && item.receiveDetails) {
                    history.push({
                        id: `${challan._id}-${item.serialNumber}`,
                        challanId: challan._id,
                        challanNumber: challan.challanNumber,
                        serviceCenterName: challan.serviceCenterName,
                        productName: item.productName,
                        modelNo: item.modelNo,
                        serialNumber: item.serialNumber,
                        rmaCode: item.rmaCode,
                        customerName: item.customerName,
                        receivedAt: item.receiveDetails.receivedAt,
                        action: item.receiveDetails.action,
                        repairCost: item.receiveDetails.repairCost || 0,
                        remarks: item.receiveDetails.remarks,
                        newSerialNumber: item.receiveDetails.newSerialNumber
                    });
                }
            });
        });

        // Sort by Received Date (Newest First)
        return history.sort((a, b) => new Date(b.receivedAt).getTime() - new Date(a.receivedAt).getTime());
    }, [challans]);

    const filteredChallans = useMemo(() => {
        return challans.filter((challan) => {
            if (!isDateInRange(challan.createdAt, dateFrom, dateTo)) return false;
            if (!challanSearchTerm.trim()) return true;
            const query = challanSearchTerm.toLowerCase().trim();
            return (
                challan.challanNumber?.toLowerCase().includes(query) ||
                challan.serviceCenterName?.toLowerCase().includes(query) ||
                challan.items?.some((item: any) =>
                    item.serialNumber?.toLowerCase().includes(query) ||
                    item.productName?.toLowerCase().includes(query) ||
                    item.customerName?.toLowerCase().includes(query) ||
                    item.rmaCode?.toLowerCase().includes(query)
                )
            );
        });
    }, [challans, challanSearchTerm, dateFrom, dateTo]);

    const filteredReceivedHistory = useMemo(() => {
        return receivedHistory.filter((item) => {
            if (!isDateInRange(item.receivedAt, dateFrom, dateTo)) return false;
            if (!historySearchTerm.trim()) return true;
            const query = historySearchTerm.toLowerCase().trim();
            return (
                item.challanNumber?.toLowerCase().includes(query) ||
                item.serviceCenterName?.toLowerCase().includes(query) ||
                item.productName?.toLowerCase().includes(query) ||
                item.serialNumber?.toLowerCase().includes(query) ||
                item.customerName?.toLowerCase().includes(query)
            );
        });
    }, [receivedHistory, historySearchTerm, dateFrom, dateTo]);

    // --- ACTIONS ---

    const handleExportXlsx = () => {
        const exportedCount = exportTransportChallansToXlsx({
            challans: filteredChallans,
            receivedHistory: filteredReceivedHistory,
            dateFrom,
            dateTo,
        });
        if (exportedCount === 0) {
            toast({
                title: "Nothing to export",
                description: "No challan items or received history match the current filters.",
                variant: "destructive",
            });
            return;
        }
        toast({
            title: "Export ready",
            description: `Exported ${exportedCount} row${exportedCount === 1 ? "" : "s"} from transport challans.`,
        });
    };

    const handleDelete = async (id: string) => {
        if (!confirm("Are you sure you want to delete this challan?")) return;
        try {
            const res = await fetch(`/api/firm-admin/transport-challans/${id}`, { method: 'DELETE' });
            if (res.ok) {
                toast({ title: "Deleted", description: "Challan deleted successfully." });
                fetchChallans();
                onChanged?.();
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

    const handleMarkAsSent = async (
        challan: any,
        logistics: {
            mode: "courier" | "hand_carry";
            courierName?: string;
            docketNumber?: string;
            personName?: string;
            totalCourierCharge: number;
        }
    ) => {
        setIsProcessing(true);
        setSendingId(challan._id);

        try {
            const res = await fetch(`/api/firm-admin/transport-challans/${challan._id}/status`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ status: 'sent', logistics })
            });

            if (!res.ok) {
                const errorData = await res.json();
                throw new Error(errorData.error || "Failed to update status");
            }

            toast({
                title: "Success",
                description:
                    logistics.totalCourierCharge > 0
                        ? `Challan marked as Sent. Courier ₹${Number(logistics.totalCourierCharge).toFixed(2)} split across ${challan.items.length} items and added to customer balances.`
                        : "Challan marked as Sent. Items updated.",
            });
            setMarkingSentChallan(null);
            onChanged?.();
            await fetchChallans();
        } catch (err: any) {
            console.error("Failed to update challan status", err);
            toast({ title: "Error", description: err.message, variant: "destructive" });
        } finally {
            setIsProcessing(false);
            setSendingId(null);
        }
    };

    const handleBatchReceive = async (payload: {
        items: any[];
        logistics: {
            mode: "courier" | "hand_carry";
            courierName?: string;
            docketNumber?: string;
            personName?: string;
            totalCourierCharge: number;
        };
    }) => {
        const selectedItems = payload.items;
        setIsProcessing(true);
        try {
            const body = {
                items: selectedItems.map(item => ({
                    originChallanId: item.originChallanId,
                    serialNumber: item.serialNumber,
                    action: item.action,
                    repairCost: item.repairCost,
                    newSerialNumber: item.newSerialNumber,
                    remarks: item.remarks
                })),
                logistics: payload.logistics,
            };

            const res = await fetch(`/api/firm-admin/transport-challans/receive`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body)
            });

            if (!res.ok) {
                const errData = await res.json();
                throw new Error(errData.error || "Failed to receive items.");
            }

            toast({
                title: "Items Received",
                description:
                    payload.logistics.totalCourierCharge > 0
                        ? `Processed ${selectedItems.length} items. Courier ₹${Number(payload.logistics.totalCourierCharge).toFixed(2)} split and added to customer balances.`
                        : `Successfully processed ${selectedItems.length} items. Service records and replacement stock have been updated where applicable.`
            });

            onChanged?.();
            await fetchChallans();

        } catch (error: any) {
            console.error("Receive Error:", error);
            toast({
                title: "Batch Failed",
                description: error.message || "Could not process received items.",
                variant: "destructive"
            });
        } finally {
            setIsProcessing(false);
        }
    };

    const handleReverseReceive = async (historyItem: any) => {
        const reason = prompt(
            `Reverse received entry for ${historyItem.serialNumber} from ${historyItem.challanNumber}?\n\nOptional reason:`,
            "Marked by mistake"
        );
        if (reason === null) return;

        setIsProcessing(true);
        try {
            const res = await fetch("/api/firm-admin/transport-challans/reverse-receive", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    challanId: historyItem.challanId,
                    serialNumber: historyItem.serialNumber,
                    reason: reason.trim(),
                }),
            });

            if (!res.ok) {
                const data = await res.json();
                throw new Error(data.error || "Failed to reverse received entry.");
            }

            toast({
                title: "Reversed",
                description: `Receive entry reversed for ${historyItem.serialNumber}.`,
            });
            onChanged?.();
            await fetchChallans();
        } catch (error: any) {
            toast({
                title: "Reverse failed",
                description: error.message || "Could not reverse this receive entry.",
                variant: "destructive",
            });
        } finally {
            setIsProcessing(false);
        }
    };

    const getBadgeStyle = (status: string) => {
        switch (status) {
            case 'fully_received': return "border-purple-600 text-purple-500";
            case 'partially_received': return "border-orange-500 text-orange-500";
            case 'sent': return "border-green-600 text-green-500";
            case 'closed': return "border-gray-600 text-gray-500";
            default: return "border-blue-500 text-blue-400";
        }
    };

    const getActionBadge = (action: string) => {
        switch (action) {
            case 'repaired': return <Badge className="bg-green-900/50 text-green-400 hover:bg-green-900/70 border-0">Repaired</Badge>;
            case 'replaced': return <Badge className="bg-blue-900/50 text-blue-400 hover:bg-blue-900/70 border-0">Replaced</Badge>;
            case 'returned_unrepaired': return <Badge className="bg-red-900/50 text-red-400 hover:bg-red-900/70 border-0">Returned Unrepaired</Badge>;
            default: return <Badge variant="outline">{action}</Badge>;
        }
    };

    return (
        <div className="space-y-6 relative">

            {isProcessing && (
                <div className="fixed inset-0 bg-black/90 z-[9999] flex flex-col items-center justify-center text-white cursor-wait">
                    <RefreshCw className="h-16 w-16 animate-spin text-blue-500 mb-6" />
                    <h3 className="text-2xl font-bold mb-2">Processing Updates...</h3>
                    <p className="text-gray-400">Please wait while we update records and inventory.</p>
                </div>
            )}

            <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
                <h2 className="text-2xl font-bold text-white">Transport Challans</h2>
                <div className="flex flex-wrap gap-2 w-full lg:w-auto items-center">
                    <Input
                        type="date"
                        value={dateFrom}
                        onChange={(e) => setDateFrom(e.target.value)}
                        className="w-[150px] bg-gray-900 border-gray-700 text-white"
                        title="From date"
                    />
                    <Input
                        type="date"
                        value={dateTo}
                        onChange={(e) => setDateTo(e.target.value)}
                        className="w-[150px] bg-gray-900 border-gray-700 text-white"
                        title="To date"
                    />
                    <Button
                        onClick={handleExportXlsx}
                        variant="outline"
                        className="border-gray-600 text-white hover:bg-gray-800 bg-transparent"
                        disabled={isProcessing || (filteredChallans.length === 0 && filteredReceivedHistory.length === 0)}
                    >
                        <Download className="mr-2 h-4 w-4" /> Export
                    </Button>
                    <Gated gate={gate()}><Button onClick={() => setIsReceiveModalOpen(true)} variant="outline" className="border-blue-600 text-blue-400 hover:bg-blue-900/20" disabled={isProcessing || readOnly}>
                        <PackageCheck className="mr-2 h-4 w-4" /> Receive Items
                    </Button></Gated>
                    <Gated gate={gate()}><Button onClick={() => setIsCreateModalOpen(true)} className="bg-blue-600 hover:bg-blue-700" disabled={isProcessing || readOnly}>
                        <Plus className="mr-2 h-4 w-4" /> Create New Challan
                    </Button></Gated>
                </div>
            </div>

            <Tabs defaultValue="active" className="w-full">
                <TabsList className="bg-gray-900 border border-gray-800 p-1 mb-4">
                    <TabsTrigger value="active" className="data-[state=active]:bg-blue-600 data-[state=active]:text-white text-gray-400">
                        <Truck className="h-4 w-4 mr-2" /> Challans
                    </TabsTrigger>
                    <TabsTrigger value="history" className="data-[state=active]:bg-blue-600 data-[state=active]:text-white text-gray-400">
                        <History className="h-4 w-4 mr-2" /> Received History
                    </TabsTrigger>
                </TabsList>

                {/* --- TAB 1: ALL CHALLANS --- */}
                <TabsContent value="active">
                    <div className="relative mb-4">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-500" />
                        <Input
                            placeholder="Search by challan no, service center, RMA, customer, product, or serial..."
                            value={challanSearchTerm}
                            onChange={(e) => setChallanSearchTerm(e.target.value)}
                            className="pl-10 bg-gray-900 border-gray-800 text-white"
                        />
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
                                ) : filteredChallans.length === 0 ? (
                                    <TableRow><TableCell colSpan={6} className="text-center py-8 text-gray-500">No challans generated yet.</TableCell></TableRow>
                                ) : (
                                    filteredChallans.map((challan) => {
                                        const status = challan.status || 'open';
                                        const isLocked = status !== 'open';
                                        const canEditChallan = isFirmAdminRole(user?.role) || !isLocked;

                                        return (
                                            <TableRow key={challan._id} className="border-gray-700 hover:bg-gray-800/50">
                                                <TableCell className="font-medium text-white">{challan.challanNumber}</TableCell>
                                                <TableCell>
                                                    <Badge variant="outline" className={getBadgeStyle(status)}>
                                                        {status.toUpperCase().replace('_', ' ')}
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
                                                            className="h-8 border-gray-600 text-gray-300 hover:text-white"
                                                            onClick={() => setViewingChallan(challan)}
                                                            disabled={isProcessing}
                                                        >
                                                            <Eye className="h-3.5 w-3.5" />
                                                        </Button>
                                                        {!isLocked && (
                                                            <Button
                                                                size="sm"
                                                                variant="outline"
                                                                className="h-8 border-green-700 text-green-500 hover:bg-green-900/20"
                                                                onClick={() => setMarkingSentChallan(challan)}
                                                                disabled={isProcessing || sendingId === challan._id}
                                                            >
                                                                {sendingId === challan._id ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Truck className="h-3.5 w-3.5 mr-1" />}
                                                                Mark Sent
                                                            </Button>
                                                        )}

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

                                                        <Button
                                                            size="sm"
                                                            variant="ghost"
                                                            className="h-8 text-gray-400 hover:text-white hover:bg-gray-800"
                                                            onClick={() => setEditingChallan(challan)}
                                                            disabled={isProcessing || !canEditChallan}
                                                            title={
                                                                canEditChallan
                                                                    ? "Edit challan"
                                                                    : "Only firm admin can edit after send"
                                                            }
                                                        >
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
                </TabsContent>

                {/* --- TAB 2: RECEIVED HISTORY --- */}
                <TabsContent value="history">
                    <div className="relative mb-4">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-500" />
                        <Input
                            placeholder="Search history by challan, service center, customer, product, or serial..."
                            value={historySearchTerm}
                            onChange={(e) => setHistorySearchTerm(e.target.value)}
                            className="pl-10 bg-gray-900 border-gray-800 text-white"
                        />
                    </div>
                    <Card className="bg-gray-900/50 border-gray-800">
                        <CardContent className="p-0">
                            <Table>
                                <TableHeader className="bg-gray-800">
                                    <TableRow className="border-gray-700">
                                        <TableHead className="text-gray-300">Received Date</TableHead>
                                        <TableHead className="text-gray-300">Product Info</TableHead>
                                        <TableHead className="text-gray-300">Challan / Source</TableHead>
                                        <TableHead className="text-gray-300">Action Taken</TableHead>
                                        <TableHead className="text-gray-300 text-right">Cost</TableHead>
                                        <TableHead className="text-gray-300">Remarks</TableHead>
                                        <TableHead className="text-gray-300 text-right">Reverse</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {filteredReceivedHistory.length === 0 ? (
                                        <TableRow>
                                            <TableCell colSpan={7} className="text-center py-12 text-gray-500">
                                                <div className="flex flex-col items-center justify-center gap-2">
                                                    <ArrowDownLeft className="h-8 w-8 text-gray-600" />
                                                    <p>No received items found yet.</p>
                                                    <p className="text-sm text-gray-600">Use "Receive Items" to log returned inventory.</p>
                                                </div>
                                            </TableCell>
                                        </TableRow>
                                    ) : (
                                        filteredReceivedHistory.map((item) => (
                                            <TableRow key={item.id} className="border-gray-700 hover:bg-gray-800/50">
                                                <TableCell className="text-white font-medium">
                                                    {new Date(item.receivedAt).toLocaleDateString()}
                                                    <div className="text-xs text-gray-500">
                                                        {new Date(item.receivedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                                    </div>
                                                </TableCell>
                                                <TableCell className="text-gray-300">
                                                    <div className="font-semibold text-white">{item.productName}</div>
                                                    <div className="text-xs">{item.modelNo}</div>
                                                    <div className="text-xs text-gray-500">S/N: {item.serialNumber}</div>
                                                    {item.rmaCode ? (
                                                        <div className="text-xs text-blue-400">RMA: {item.rmaCode}</div>
                                                    ) : null}
                                                    {item.newSerialNumber && (
                                                        <div className="text-xs text-blue-400 mt-1">New S/N: {item.newSerialNumber}</div>
                                                    )}
                                                </TableCell>
                                                <TableCell className="text-gray-400">
                                                    <div className="text-blue-400 font-medium">{item.challanNumber}</div>
                                                    <div className="text-xs">{item.serviceCenterName}</div>
                                                </TableCell>
                                                <TableCell>
                                                    {getActionBadge(item.action)}
                                                </TableCell>
                                                <TableCell className="text-right text-gray-300 font-mono">
                                                    {item.repairCost > 0 ? `₹${item.repairCost}` : '-'}
                                                </TableCell>
                                                <TableCell className="text-gray-400 max-w-[200px] truncate" title={item.remarks}>
                                                    {item.remarks || "No remarks"}
                                                </TableCell>
                                                <TableCell className="text-right">
                                                    {isFirmAdminRole(user?.role) ? (
                                                        <Button
                                                            size="sm"
                                                            variant="outline"
                                                            className="h-8 border-red-700 text-red-400 hover:bg-red-900/20"
                                                            onClick={() => handleReverseReceive(item)}
                                                            disabled={isProcessing}
                                                        >
                                                            Reverse
                                                        </Button>
                                                    ) : (
                                                        <span className="text-xs text-gray-500">Firm Admin only</span>
                                                    )}
                                                </TableCell>
                                            </TableRow>
                                        ))
                                    )}
                                </TableBody>
                            </Table>
                        </CardContent>
                    </Card>
                </TabsContent>
            </Tabs>

            {/* MODALS */}
            {isCreateModalOpen && (
                <CreateTransportChallanModal
                    onClose={() => setIsCreateModalOpen(false)}
                    onSuccess={() => { fetchChallans(); onChanged?.(); }}
                />
            )}

            {editingChallan && (
                <EditTransportChallanModal
                    challan={editingChallan}
                    onClose={() => setEditingChallan(null)}
                    onSuccess={() => { fetchChallans(); onChanged?.(); }}
                />
            )}

            {isReceiveModalOpen && (
                <ReceiveTransportChallanModal
                    sentChallans={challans.filter(c => c.status === 'sent' || c.status === 'partially_received')}
                    onClose={() => setIsReceiveModalOpen(false)}
                    onSubmit={handleBatchReceive}
                />
            )}

            {markingSentChallan && (
                <MarkSentTransportChallanModal
                    challan={markingSentChallan}
                    onClose={() => setMarkingSentChallan(null)}
                    onSubmit={(logistics) => handleMarkAsSent(markingSentChallan, logistics)}
                />
            )}

            {viewingChallan && (
                <TransportChallanDetailsModal
                    challan={viewingChallan}
                    onClose={() => setViewingChallan(null)}
                />
            )}
        </div>
    );
}
