// components/stock-view.tsx
"use client"

import React, { useState, useEffect, useMemo } from 'react';
import { isToday, startOfDay, endOfDay, parseISO } from "date-fns";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Search, Package, Send, Loader2, AlertCircle, X, Plus, Trash2, Receipt, Edit, FileText, Download } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { ServiceStatus } from "@/lib/models/serviceRequest.model";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CreateReplacementStockModal } from "@/components/modals/create-replacement-stock-modal"; // Import the modal
import { DirectStockBillModal } from "@/components/modals/direct-stock-bill-modal";
import { EditDirectStockBillModal } from "@/components/modals/edit-direct-stock-bill-modal";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { exportStockToXlsx } from "@/lib/export-stock";
import { Gated, useWriteGate, useEntitlements, visibleStockSubTabs } from "@/components/entitlements";
import { useAuth } from "@/components/auth-provider";

// Mapping from status keys to labels and colors (reuse from dashboards)
const statusLabels: Record<ServiceStatus, string> = { in_for_service: "In for Service", gone_for_service: "Gone for Service", in_house_repair: "In House Repair", same_day_replacement: "Same Day Replacement", back_from_service: "Back from Service", rejected_for_service: "Rejected for Service", closed: "Closed", };
const statusColors: Record<ServiceStatus, string> = { in_for_service: "bg-blue-600", gone_for_service: "bg-yellow-600", in_house_repair: "bg-purple-600", same_day_replacement: "bg-green-600", back_from_service: "bg-emerald-600", rejected_for_service: "bg-red-600", closed: "bg-gray-500", };

// Interface definition needs to accommodate fields from both regular and replacement stock
// Using a more generic structure or checking field existence during rendering
interface StockItem {
    id: string; // Replacement stock ID or ServiceRequest ID
    _id?: string; // Original ServiceRequest ID if applicable
    rmaCode?: string; // May not exist for replacement stock
    productId: string;
    productName: string;
    model: string; // Use 'model' consistently, or map 'modelNo'
    modelNo?: string; // Original field from replacement stock
    serialNumber: string;
    status: ServiceStatus | 'available' | 'used' | 'unrepaired'; // Union of statuses
    repairCycleCount?: number; // Replacement stock: how many repair round trips this unit has had
    outForRepair?: boolean; // Replacement stock: currently away at a service center
    requesterName?: string; // May not exist for replacement stock
    lastStatusUpdateDate?: string | null; // Date for regular stock
    addedAt?: string | null; // Date for replacement stock
    addedBy?: string | null; // User for replacement stock
    usedAt?: string | null; // Date for used replacement stock
    usedInRma?: string | null; // RMA for used replacement stock
    usedInOnSite?: string | null; // On-site ticket for a DOA replacement unit
    faultyFromOnSite?: string | null; // On-site ticket whose DOA made this unit faulty stock
    atBranch?: string | null; // On-site service center this unit was transferred to
    branchTransferNo?: string | null; // The transfer (BT-...) that moved it there
    usedInDirectBill?: string | null; // Direct stock bill number
    directStockBillId?: string | null;
    directBillInvoiceUrl?: string | null;
    usedByCustomerName?: string | null; // Direct billed customer
    originalSerialNumber?: string | null; // Original SN for used replacement stock
    companyName?: string; // From replacement stock
}


interface StockData {
    inStockItems: StockItem[];
    sentForServiceItems: StockItem[];
    replacementStockItems: StockItem[]; // Add this
}

type FilterType = 'today' | 'all' | 'range';

// Helper to format Date to YYYY-MM-DD for input value
const formatDateForInput = (date: Date | undefined): string => {
    if (!date) return "";
    const adjustedDate = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    return adjustedDate.toISOString().split('T')[0];
};


export function StockView() {
    const { toast } = useToast();
    const { user } = useAuth();
    const { entitlements } = useEntitlements();
    const gate = useWriteGate();
    const subTabs = visibleStockSubTabs(user?.role ?? "", user?.permissions, entitlements);
    const [stockData, setStockData] = useState<StockData>({ inStockItems: [], sentForServiceItems: [], replacementStockItems: [] });
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [searchTerm, setSearchTerm] = useState("");
    const [activeTab, setActiveTab] = useState("inStock");
    const [filterType, setFilterType] = useState<FilterType>('all');
    const [startDateString, setStartDateString] = useState<string>("");
    const [endDateString, setEndDateString] = useState<string>("");

    // --- State for Add/Delete Replacement Stock ---
    const [showAddReplacementModal, setShowAddReplacementModal] = useState(false);
    const [itemToDelete, setItemToDelete] = useState<{ id: string; serialNumber: string } | null>(null);
    const [itemToBill, setItemToBill] = useState<StockItem | null>(null);
    const [billToEdit, setBillToEdit] = useState<string | null>(null);
    const [billToDelete, setBillToDelete] = useState<{ id: string; billNumber: string } | null>(null);
    const [deleting, setDeleting] = useState(false);
    const [deletingBill, setDeletingBill] = useState(false);

    useEffect(() => {
        fetchStockData();
    }, []); // Fetch on initial mount

    const fetchStockData = async () => {
        setLoading(true);
        setError(null);
        try {
            // Fetch existing stock
            const stockResponse = await fetch('/api/stock');
            if (!stockResponse.ok) {
                const errorData = await stockResponse.json();
                throw new Error(errorData.error || 'Failed to fetch main stock data');
            }
            const stock: { inStockItems: StockItem[], sentForServiceItems: StockItem[] } = await stockResponse.json();

            // Fetch replacement stock
            const replacementResponse = await fetch('/api/firm-admin/replacement-stock'); // Fetches ALL replacement stock
            if (!replacementResponse.ok) {
                const errorData = await replacementResponse.json();
                throw new Error(errorData.error || 'Failed to fetch replacement stock data');
            }
            // Ensure the fetched data matches the StockItem structure or adapt it
             const replacementStock: StockItem[] = (await replacementResponse.json()).map((item: any) => ({
                 ...item,
                 model: item.modelNo, // Map modelNo to model for consistency in table
             }));

            // Combine data
            setStockData({
                inStockItems: stock.inStockItems,
                sentForServiceItems: stock.sentForServiceItems,
                replacementStockItems: replacementStock // Set replacement stock
            });

        } catch (err: any) {
            setError(err.message);
            toast({
                title: "Error Fetching Stock",
                description: err.message,
                variant: "destructive",
            });
        } finally {
            setLoading(false);
        }
    };

    // Clear date range when switching filter type away from 'range'
    useEffect(() => {
        if (filterType !== 'range') {
            setStartDateString("");
            setEndDateString("");
        }
    }, [filterType]);

    const applyStockFilters = (source: StockItem[], dateField: keyof StockItem) => {
        let items = [...source];
        if (searchTerm) {
            const lowerSearch = searchTerm.toLowerCase().trim();
            items = items.filter((item) =>
                item.rmaCode?.toLowerCase().includes(lowerSearch) ||
                item.productName?.toLowerCase().includes(lowerSearch) ||
                (item.model || item.modelNo)?.toLowerCase().includes(lowerSearch) ||
                item.serialNumber?.toLowerCase().includes(lowerSearch) ||
                item.requesterName?.toLowerCase().includes(lowerSearch) ||
                item.status?.toLowerCase().includes(lowerSearch) ||
                item.addedBy?.toLowerCase().includes(lowerSearch) ||
                item.usedInRma?.toLowerCase().includes(lowerSearch) ||
                item.usedInOnSite?.toLowerCase().includes(lowerSearch) ||
                item.faultyFromOnSite?.toLowerCase().includes(lowerSearch) ||
                item.originalSerialNumber?.toLowerCase().includes(lowerSearch)
            );
        }
        if (filterType === "today") {
            items = items.filter((item) => {
                const dateValue = item[dateField];
                return dateValue && isToday(parseISO(dateValue as string));
            });
        } else if (filterType === "range" && (startDateString || endDateString)) {
            items = items.filter((item) => {
                const dateValue = item[dateField];
                if (!dateValue) return false;
                const itemDate = startOfDay(parseISO(dateValue as string));
                const start = startDateString ? startOfDay(parseISO(startDateString)) : null;
                const end = endDateString ? endOfDay(parseISO(endDateString)) : null;
                const isAfterStart = start ? itemDate >= start : true;
                const isBeforeEnd = end ? itemDate <= end : true;
                return isAfterStart && isBeforeEnd;
            });
        }
        items.sort((a, b) => {
            const dateA = a[dateField] ? parseISO(a[dateField] as string).getTime() : 0;
            const dateB = b[dateField] ? parseISO(b[dateField] as string).getTime() : 0;
            return dateB - dateA;
        });
        return items;
    };

     // --- Filter Logic ---
    const filteredItems = useMemo(() => {
        if (activeTab === "inStock") {
            return applyStockFilters(stockData.inStockItems, "lastStatusUpdateDate");
        }
        if (activeTab === "sentForService") {
            return applyStockFilters(stockData.sentForServiceItems, "lastStatusUpdateDate");
        }
        return applyStockFilters(stockData.replacementStockItems, "addedAt");
    }, [activeTab, stockData, searchTerm, filterType, startDateString, endDateString]);

    const handleExportXlsx = () => {
        const dateFilterLabel =
            filterType === "today"
                ? "Today"
                : filterType === "range"
                    ? `${startDateString || "…"} to ${endDateString || "…"}`
                    : "All dates";
        const exportedCount = exportStockToXlsx({
            inStockItems: applyStockFilters(stockData.inStockItems, "lastStatusUpdateDate"),
            sentForServiceItems: applyStockFilters(stockData.sentForServiceItems, "lastStatusUpdateDate"),
            replacementStockItems: applyStockFilters(stockData.replacementStockItems, "addedAt"),
            dateFrom: startDateString,
            dateTo: endDateString,
            dateFilterLabel,
        });
        if (exportedCount === 0) {
            toast({
                title: "Nothing to export",
                description: "No stock items match the current filters.",
                variant: "destructive",
            });
            return;
        }
        toast({
            title: "Export ready",
            description: `Exported ${exportedCount} stock row${exportedCount === 1 ? "" : "s"} across In Stock, Sent for Service, and Replacement Stock.`,
        });
    };

     // --- Delete Handler ---
     const handleDeleteReplacementItem = async () => {
        if (!itemToDelete) return;
        setDeleting(true);
        try {
            const response = await fetch(`/api/firm-admin/replacement-stock/${itemToDelete.id}`, {
                method: 'DELETE',
            });
            if (!response.ok) {
                const errorData = await response.json();
                throw new Error(errorData.error || "Failed to delete item.");
            }
            toast({ title: "Success", description: `Item ${itemToDelete.serialNumber} deleted.` });
            setItemToDelete(null);
            fetchStockData(); // Refresh the list
        } catch (error: any) {
            toast({ title: "Error", description: error.message, variant: "destructive" });
        } finally {
            setDeleting(false);
        }
    };

     const handleDeleteDirectBill = async () => {
        if (!billToDelete) return;
        setDeletingBill(true);
        try {
            const response = await fetch(`/api/firm-admin/direct-stock-bills/${billToDelete.id}`, {
                method: 'DELETE',
            });
            if (!response.ok) {
                const errorData = await response.json();
                throw new Error(errorData.error || "Failed to delete bill.");
            }
            toast({
                title: "Bill deleted",
                description: `Bill ${billToDelete.billNumber} deleted and stock item restored to available.`,
            });
            setBillToDelete(null);
            fetchStockData();
        } catch (error: any) {
            toast({ title: "Error", description: error.message, variant: "destructive" });
        } finally {
            setDeletingBill(false);
        }
    };

    // --- Render Table Logic ---
    const renderTable = (items: StockItem[], emptyMessage: string) => {
        if (items.length === 0) {
            return <p className="text-center text-gray-400 py-8">{emptyMessage}</p>;
        }
        const isReplacementTab = activeTab === 'replacementStock';

        return (
            <Table>
                <TableHeader>
                    <TableRow className="hover:bg-gray-700/50 border-gray-700">
                        <TableHead className="text-white">Product</TableHead>
                        <TableHead className="text-white">Model</TableHead>
                        <TableHead className="text-white">Serial No.</TableHead>
                        <TableHead className="text-white">Status</TableHead>
                        {!isReplacementTab && <TableHead className="text-white">RMA Code</TableHead>}
                        {!isReplacementTab && <TableHead className="text-white">Requester</TableHead>}
                        {!isReplacementTab && <TableHead className="text-white">Last Updated</TableHead>}
                        {isReplacementTab && <TableHead className="text-white">Added By</TableHead>}
                        {isReplacementTab && <TableHead className="text-white">Added At</TableHead>}
                        {isReplacementTab && <TableHead className="text-white">Used Info</TableHead>}
                        {isReplacementTab && <TableHead className="text-white text-right">Actions</TableHead>}
                    </TableRow>
                </TableHeader>
                <TableBody>
                    {items.map((item) => (
                        <TableRow key={`${item.id}-${item.serialNumber}`} className="hover:bg-gray-700/50 border-gray-700">
                            <TableCell className="text-gray-300">{item.productName}</TableCell>
                            <TableCell className="text-gray-300">{item.model || item.modelNo}</TableCell> {/* Display model */}
                            <TableCell className="font-mono text-gray-300 text-xs">{item.serialNumber}</TableCell>
                            <TableCell>
                                {isReplacementTab ? (
                                    <div className="flex flex-col gap-1">
                                        <Badge
                                            className={`${
                                                item.status === 'available'
                                                    ? 'bg-green-600'
                                                    : item.status === 'unrepaired'
                                                    ? 'bg-amber-600'
                                                    : 'bg-gray-500'
                                            } text-white capitalize w-fit`}
                                        >
                                            {item.atBranch ? 'at service center' : item.status}
                                        </Badge>
                                        {item.atBranch && (
                                            <Badge variant="outline" className="border-indigo-500 text-indigo-300 w-fit text-[10px]">
                                                {item.atBranch}
                                            </Badge>
                                        )}
                                        {item.outForRepair && (
                                            <Badge variant="outline" className="border-purple-500 text-purple-300 w-fit text-[10px]">
                                                Out for repair
                                            </Badge>
                                        )}
                                        {!!item.repairCycleCount && item.repairCycleCount > 0 && (
                                            <span className="text-[10px] text-gray-500">
                                                {item.repairCycleCount} repair trip{item.repairCycleCount === 1 ? "" : "s"}
                                            </span>
                                        )}
                                    </div>
                                ) : (
                                    <Badge className={`${statusColors[item.status as ServiceStatus] || 'bg-gray-500'} text-white`}>
                                        {statusLabels[item.status as ServiceStatus] || item.status}
                                    </Badge>
                                )}
                            </TableCell>
                            {!isReplacementTab && <TableCell className="text-gray-300">{item.rmaCode}</TableCell>}
                            {!isReplacementTab && <TableCell className="text-gray-300">{item.requesterName}</TableCell>}
                            {!isReplacementTab && <TableCell className="text-gray-400 text-xs">{item.lastStatusUpdateDate ? new Date(item.lastStatusUpdateDate).toLocaleString() : 'N/A'}</TableCell>}
                            {isReplacementTab && <TableCell className="text-gray-300">{item.addedBy || 'N/A'}</TableCell>}
                            {isReplacementTab && <TableCell className="text-gray-400 text-xs">{item.addedAt ? new Date(item.addedAt).toLocaleString() : 'N/A'}</TableCell>}
                             {isReplacementTab && (
                                 <TableCell className="text-gray-400 text-xs">
                                     {item.atBranch ? (
                                         <>
                                             Transferred to {item.atBranch} <br />
                                             {item.branchTransferNo && <>Transfer: {item.branchTransferNo}</>}
                                         </>
                                     ) : item.status === 'used' ? (
                                         <>
                                             RMA: {item.usedInRma || 'N/A'} <br />
                                             {item.usedInOnSite && <>On-site (DOA): {item.usedInOnSite} <br /></>}
                                             Bill: {item.usedInDirectBill || 'N/A'} <br />
                                             Customer: {item.usedByCustomerName || 'N/A'} <br />
                                             Replaced: {item.originalSerialNumber || 'N/A'} <br />
                                             Date: {item.usedAt ? new Date(item.usedAt).toLocaleDateString() : 'N/A'}
                                         </>
                                     ) : item.status === 'unrepaired' && item.faultyFromOnSite ? (
                                         <>Faulty unit taken back on on-site DOA {item.faultyFromOnSite}</>
                                     ) : '-'}
                                 </TableCell>
                             )}
                            {isReplacementTab && (
                                <TableCell className="text-right">
                                    {item.status === 'available' && (
                                        <div className="flex justify-end gap-2">
                                            <Button
                                                variant="outline"
                                                size="sm"
                                                onClick={() => setItemToBill(item)}
                                                disabled={gate().disabled}
                                                className="border-emerald-600 text-emerald-300 hover:bg-emerald-600 hover:text-white bg-transparent"
                                                title="Bill this stock item"
                                            >
                                                <Receipt className="h-4 w-4" />
                                            </Button>
                                            <Button
                                                variant="destructive"
                                                size="sm"
                                                onClick={() => setItemToDelete({ id: item.id, serialNumber: item.serialNumber })}
                                                disabled={deleting}
                                                title="Delete Item"
                                            >
                                                <Trash2 className="h-4 w-4" />
                                            </Button>
                                        </div>
                                    )}
                                    {item.status === 'used' && item.directStockBillId && (
                                        <div className="flex justify-end gap-2">
                                            {item.directBillInvoiceUrl && (
                                                <Button size="sm" variant="outline" className="h-8 border-gray-600 text-gray-300 hover:text-white" asChild>
                                                    <a href={item.directBillInvoiceUrl} target="_blank" rel="noopener noreferrer" title="View invoice">
                                                        <FileText className="h-4 w-4" />
                                                    </a>
                                                </Button>
                                            )}
                                            <Button
                                                variant="outline"
                                                size="sm"
                                                onClick={() => setBillToEdit(item.directStockBillId!)}
                                                disabled={gate().disabled}
                                                className="border-blue-600 text-blue-300 hover:bg-blue-600 hover:text-white bg-transparent"
                                                title="Edit bill"
                                            >
                                                <Edit className="h-4 w-4" />
                                            </Button>
                                            <Button
                                                variant="destructive"
                                                size="sm"
                                                onClick={() => setBillToDelete({
                                                    id: item.directStockBillId!,
                                                    billNumber: item.usedInDirectBill || "bill",
                                                })}
                                                disabled={deletingBill}
                                                title="Delete bill"
                                            >
                                                <Trash2 className="h-4 w-4" />
                                            </Button>
                                        </div>
                                    )}
                                </TableCell>
                            )}
                        </TableRow>
                    ))}
                </TableBody>
            </Table>
        );
    };

    // --- JSX Return ---
    return (
        <> {/* Added Fragment shorthand */}
            <Card className="bg-gray-800 border-gray-700">
                <CardHeader>
                    <CardTitle className="text-white">Stock Overview</CardTitle>
                    <div className="flex flex-col md:flex-row gap-4 mt-4 items-center">
                        {/* Search Input */}
                        <div className="relative flex-1 w-full md:w-auto">
                            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 h-4 w-4" />
                            <Input
                                placeholder="Search..."
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                                className="pl-10 bg-gray-700 border-gray-600 text-white"
                            />
                        </div>

                        {/* Filter Type Selector */}
                        <div className="w-full md:w-auto">
                            <Select value={filterType} onValueChange={(value: FilterType) => setFilterType(value)}>
                                <SelectTrigger className="w-full md:w-[180px] bg-gray-700 border-gray-600 text-white">
                                    <SelectValue placeholder="Filter by date" />
                                </SelectTrigger>
                                <SelectContent className="bg-gray-800 border-gray-600 text-white">
                                    <SelectItem value="all">All Time</SelectItem>
                                    <SelectItem value="today">Updated Today</SelectItem>
                                    <SelectItem value="range">Date Range</SelectItem>
                                </SelectContent>
                            </Select>
                        </div>

                        {/* Conditional Native Date Inputs */}
                        {filterType === 'range' && (
                            <div className="flex gap-2 items-center flex-wrap w-full md:w-auto">
                                <Input
                                    type="date"
                                    value={startDateString}
                                    onChange={(e) => setStartDateString(e.target.value)}
                                    className="w-full sm:w-[180px] bg-gray-700 border-gray-600 text-white"
                                    max={endDateString || undefined}
                                />
                                <Input
                                    type="date"
                                    value={endDateString}
                                    onChange={(e) => setEndDateString(e.target.value)}
                                    className="w-full sm:w-[180px] bg-gray-700 border-gray-600 text-white"
                                    min={startDateString || undefined}
                                />
                                {(startDateString || endDateString) && (
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        onClick={() => { setStartDateString(""); setEndDateString(""); }}
                                        className="text-gray-400 hover:text-white"
                                        title="Clear date range"
                                    >
                                        <X className="h-4 w-4" />
                                    </Button>
                                )}
                            </div>
                        )}
                        <Button
                            onClick={handleExportXlsx}
                            variant="outline"
                            className="border-gray-600 text-white hover:bg-gray-700 bg-transparent"
                            disabled={loading}
                        >
                            <Download className="h-4 w-4 mr-2" /> Export Excel
                        </Button>
                    </div>
                </CardHeader>
                <CardContent className="p-0">
                    <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
                        <TabsList className="bg-gray-900/50 border-b border-gray-700 rounded-none p-0 mx-6 grid grid-cols-3">
                            {subTabs.includes("inStock") && <TabsTrigger
                                value="inStock"
                                className="flex-1 data-[state=active]:bg-red-600 data-[state=active]:text-white rounded-none py-3"
                            >
                                <Package className="h-4 w-4 mr-2" />
                                In Stock ({stockData.inStockItems.length})
                            </TabsTrigger>}
                            {subTabs.includes("sentForService") && <TabsTrigger
                                value="sentForService"
                                className="flex-1 data-[state=active]:bg-red-600 data-[state=active]:text-white rounded-none py-3"
                            >
                                <Send className="h-4 w-4 mr-2" />
                                Sent for Service ({stockData.sentForServiceItems.length})
                            </TabsTrigger>}
                            {subTabs.includes("replacementStock") && <TabsTrigger
                                value="replacementStock"
                                className="flex-1 data-[state=active]:bg-red-600 data-[state=active]:text-white rounded-none py-3"
                            >
                                <Package className="h-4 w-4 mr-2" />
                                Replacement Stock ({stockData.replacementStockItems.length})
                            </TabsTrigger>}
                        </TabsList>
                         {/* Add Replacement Stock Button - moved outside TabsList */}
                         {activeTab === 'replacementStock' && (
                            <div className="px-6 pt-4 flex justify-end">
                                <Gated gate={gate()}><Button onClick={() => setShowAddReplacementModal(true)} className="bg-red-600 hover:bg-red-700" disabled={gate().disabled}>
                                    <Plus className="h-4 w-4 mr-2" /> Add Replacement Stock
                                </Button></Gated>
                            </div>
                        )}
                        <div className="p-6 pt-2"> {/* Adjusted padding top */}
                            {loading && (
                                <div className="flex justify-center items-center py-10">
                                    <Loader2 className="h-8 w-8 animate-spin text-gray-400" />
                                </div>
                            )}
                            {error && (
                                <div className="flex flex-col items-center justify-center py-10 text-red-400">
                                    <AlertCircle className="h-8 w-8 mb-2" />
                                    <p>Error loading stock data:</p>
                                    <p className="text-sm text-gray-500">{error}</p>
                                </div>
                            )}
                            {!loading && !error && (
                                <>
                                    <TabsContent value="inStock" className="mt-0">
                                        <p className="text-sm text-gray-400 mb-4">Showing {filteredItems.length} item(s)</p>
                                        {renderTable(filteredItems, "No items currently in stock matching filters.")}
                                    </TabsContent>
                                    <TabsContent value="sentForService" className="mt-0">
                                        <p className="text-sm text-gray-400 mb-4">Showing {filteredItems.length} item(s)</p>
                                        {renderTable(filteredItems, "No items currently sent for service matching filters.")}
                                    </TabsContent>
                                    <TabsContent value="replacementStock" className="mt-0">
                                        <p className="text-sm text-gray-400 mb-4">Showing {filteredItems.length} item(s)</p>
                                        {renderTable(filteredItems, "No items currently in replacement stock matching filters.")}
                                    </TabsContent>
                                </>
                            )}
                        </div>
                    </Tabs>
                </CardContent>
            </Card>

            {/* --- Modals --- */}
            {showAddReplacementModal && (
                <CreateReplacementStockModal
                    onClose={() => setShowAddReplacementModal(false)}
                    onSubmitSuccess={() => {
                        setShowAddReplacementModal(false);
                        fetchStockData(); // Refresh stock data after adding
                    }}
                />
            )}
            {itemToDelete && (
                <AlertDialog open={!!itemToDelete} onOpenChange={() => setItemToDelete(null)}>
                    <AlertDialogContent>
                        <AlertDialogHeader>
                            <AlertDialogTitle>Are you sure?</AlertDialogTitle>
                            <AlertDialogDescription>
                                This action cannot be undone. This will permanently delete the replacement stock item with serial number <span className="font-bold">{itemToDelete.serialNumber}</span>.
                            </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                            <AlertDialogCancel>Cancel</AlertDialogCancel>
                            <AlertDialogAction onClick={handleDeleteReplacementItem} disabled={deleting} className="bg-red-600 hover:bg-red-700">
                                {deleting ? "Deleting..." : "Delete"}
                            </AlertDialogAction>
                        </AlertDialogFooter>
                    </AlertDialogContent>
                </AlertDialog>
            )}
            {itemToBill && (
                <DirectStockBillModal
                    stockItem={itemToBill}
                    onClose={() => setItemToBill(null)}
                    onSuccess={fetchStockData}
                />
            )}
            {billToEdit && (
                <EditDirectStockBillModal
                    billId={billToEdit}
                    onClose={() => setBillToEdit(null)}
                    onSuccess={fetchStockData}
                />
            )}
            {billToDelete && (
                <AlertDialog open={!!billToDelete} onOpenChange={() => setBillToDelete(null)}>
                    <AlertDialogContent>
                        <AlertDialogHeader>
                            <AlertDialogTitle>Delete this bill?</AlertDialogTitle>
                            <AlertDialogDescription>
                                This will delete bill <span className="font-bold">{billToDelete.billNumber}</span>, remove its invoice PDF, and restore the replacement stock item back to available.
                            </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                            <AlertDialogCancel>Cancel</AlertDialogCancel>
                            <AlertDialogAction onClick={handleDeleteDirectBill} disabled={deletingBill} className="bg-red-600 hover:bg-red-700">
                                {deletingBill ? "Deleting..." : "Delete Bill"}
                            </AlertDialogAction>
                        </AlertDialogFooter>
                    </AlertDialogContent>
                </AlertDialog>
            )}
        </> // Close Fragment
    );
}
