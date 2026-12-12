"use client"

import { useState, useEffect, useMemo, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Checkbox } from "@/components/ui/checkbox";
import { X, Truck, Save, Search, Lock, AlertTriangle } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { useAuth } from "@/components/auth-provider";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { isFirmAdminRole } from "@/lib/auth/roles"

interface EditTransportChallanModalProps {
    challan: any;
    onClose: () => void;
    onSuccess: () => void;
}

export function EditTransportChallanModal({ challan, onClose, onSuccess }: EditTransportChallanModalProps) {
    const { toast } = useToast();
    const { user } = useAuth();
    const [loading, setLoading] = useState(false);
    const [notes, setNotes] = useState(challan.notes || "");
    const [weight, setWeight] = useState(challan.weight || "");

    // Item Selection State
    const [stockItems, setStockItems] = useState<any[]>([]);
    // Every item seen across searches, so selections made under an earlier search still save.
    const knownItemsRef = useRef<Map<string, any>>(new Map());
    
    // Store Unique Keys (ServiceReqId + Serial) instead of just Serials
    const [selectedItemKeys, setSelectedItemKeys] = useState<string[]>([]);
    
    const [searchTerm, setSearchTerm] = useState("");
    const [isSearching, setIsSearching] = useState(false);

    // Firm admin can edit items even after send; employees stay locked once not open.
    const isFirmAdmin = isFirmAdminRole(user?.role);
    const isLocked = challan.status !== "open" && !isFirmAdmin;
    const canEditItems = challan.status === "open" || isFirmAdmin;

    // The receiver can be changed only until the challan is sent.
    const canChangeCenter = challan.status === "open";
    const originalCenterId = String(challan.serviceCenterId || "");
    const [serviceCenters, setServiceCenters] = useState<{ _id: string; name: string }[]>([]);
    const [selectedCenterId, setSelectedCenterId] = useState(originalCenterId);

    useEffect(() => {
        if (!canChangeCenter) return;
        fetch('/api/firm-admin/service-contacts')
            .then((res) => (res.ok ? res.json() : []))
            .then((contacts) => setServiceCenters(Array.isArray(contacts) ? contacts : []))
            .catch((error) => console.error("Failed to load service centers", error));
    }, [canChangeCenter]);

    const centerOptions = useMemo(() => {
        const options = serviceCenters.map((sc) => ({ value: String(sc._id), label: sc.name }));
        // A challan addressed to an older-style contact still shows its current receiver.
        if (originalCenterId && !options.some((o) => o.value === originalCenterId)) {
            options.unshift({ value: originalCenterId, label: challan.serviceCenterName || "Current service center" });
        }
        return options;
    }, [serviceCenters, originalCenterId, challan.serviceCenterName]);

    const centerChanged = canChangeCenter && !!selectedCenterId && selectedCenterId !== originalCenterId;

    // Helper to generate Unique Key
    const getItemKey = (item: any) => {
        if (item.replacementStockId) {
            const stockId = typeof item.replacementStockId === 'object'
                ? item.replacementStockId.$oid || item.replacementStockId.toString()
                : item.replacementStockId;
            return `stock-${stockId}`;
        }
        // Handle case where serviceRequestId might be an object or string
        const sId = typeof item.serviceRequestId === 'object'
            ? item.serviceRequestId.$oid || item.serviceRequestId.toString()
            : item.serviceRequestId;
        return `${sId}-${item.serialNumber}`;
    };

    // 1. Initialize State with current Challan Items using Unique Keys
    useEffect(() => {
        if (challan.items) {
            setSelectedItemKeys(challan.items.map((i: any) => getItemKey(i)));
        }
    }, [challan]);

    // 2. Fetch Available Stock (Only if Editable)
    useEffect(() => {
        if (!canEditItems) return;

        const fetchStock = async () => {
            setIsSearching(true);
            try {
                const query = searchTerm.trim() ? `?search=${encodeURIComponent(searchTerm.trim())}` : '';
                const res = await fetch(`/api/firm-admin/transport-challans/stock${query}`);
                if (res.ok) {
                    let data = await res.json();

                    // CRITICAL: The stock API returns *available* items. 
                    // We must ensure the items *already in this challan* are also visible in the list.
                    // We merge current items using the UNIQUE KEY check.

                    const stockKeys = new Set(data.map((i: any) => getItemKey(i)));
                    
                    const currentChallanItems = challan.items.map((i: any) => ({
                        ...i,
                        // Ensure shape matches Stock Item. 
                        // Normalize 'startingStatus' back to 'status' for the UI list so it matches API data.
                        status: i.startingStatus || i.status || 'in_for_service'
                    }));

                    // Add current items to the list if they are missing from stock API
                    const term = searchTerm.trim().toLowerCase();
                    const matchesSearch = (i: any) =>
                        !term ||
                        [i.serialNumber, i.rmaCode, i.productName, i.modelNo, i.customerName, i.customerNewSerial].some((v) =>
                            String(v ?? "").toLowerCase().includes(term)
                        );

                    // While searching, only keep challan items that match the search; the rest stay selected but hidden.
                    const missingItems = currentChallanItems.filter(
                        (i: any) => !stockKeys.has(getItemKey(i)) && matchesSearch(i)
                    );

                    for (const i of [...currentChallanItems, ...data]) {
                        if (!knownItemsRef.current.has(getItemKey(i)) || stockKeys.has(getItemKey(i))) {
                            knownItemsRef.current.set(getItemKey(i), i);
                        }
                    }

                    setStockItems([...missingItems, ...data]);
                }
            } catch (error) {
                console.error("Error fetching stock", error);
            } finally {
                setIsSearching(false);
            }
        };

        const debounceTimer = setTimeout(() => {
            fetchStock();
        }, 300);

        return () => clearTimeout(debounceTimer);
    }, [searchTerm, canEditItems, challan.items]);

    const toggleItemSelection = (item: any) => {
        if (!canEditItems) return;
        // Already-received lines cannot be removed here — reverse receive first.
        if (item.received) {
            toast({
                title: "Received item locked",
                description: "Reverse this receive from Received History before removing it from the challan.",
                variant: "destructive",
            });
            return;
        }
        const key = getItemKey(item);
        setSelectedItemKeys(prev =>
            prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]
        );
    };

    const handleSelectAll = () => {
        if (!canEditItems) return;
        // Logic: If all visible items are selected, deselect them. Otherwise select all visible.
        const visibleKeys = stockItems.map(i => getItemKey(i));
        const allSelected = visibleKeys.every(k => selectedItemKeys.includes(k));

        if (allSelected) {
            // Keep already-received items selected
            const receivedKeys = stockItems.filter((i) => i.received).map((i) => getItemKey(i));
            setSelectedItemKeys((prev) => Array.from(new Set([...prev.filter((k) => !visibleKeys.includes(k)), ...receivedKeys])));
        } else {
            // Merge current selection with all visible
            setSelectedItemKeys(prev => Array.from(new Set([...prev, ...visibleKeys])));
        }
    };

    const handleSubmit = async () => {
        setLoading(true);
        try {
            const payload: any = { notes, weight };
            if (centerChanged) payload.serviceCenterId = selectedCenterId;

            // Only update items if editable
            if (canEditItems) {
                if (selectedItemKeys.length === 0) {
                    throw new Error("Challan must have at least one item.");
                }

                // Filter stock items to get the full objects of selected keys
                const rawItems = selectedItemKeys
                    .map(k => knownItemsRef.current.get(k))
                    .filter((i): i is any => !!i);

                // Safety check
                if (rawItems.length !== selectedItemKeys.length) {
                     console.warn("Mismatch in selected items vs found stock items");
                }

                // --- CRITICAL UPDATE ---
                // We must format the items exactly how the DB/Backend expects them.
                // specifically mapping 'status' (from UI/Stock) -> 'startingStatus' (for DB Logic)
                const finalItems = rawItems.map(item =>
                    item.replacementStockId
                        ? {
                              replacementStockId: item.replacementStockId,
                              serialNumber: item.serialNumber,
                              productName: item.productName,
                              modelNo: item.modelNo,
                              problemDescription: item.problemDescription,
                          }
                        : {
                              serviceRequestId: item.serviceRequestId,
                              rmaCode: item.rmaCode,
                              customerName: item.customerName,
                              serialNumber: item.serialNumber,
                              productName: item.productName,
                              modelNo: item.modelNo,
                              problemDescription: item.problemDescription,

                              // MAPPING: Ensure we save the correct status for logic (notifications)
                              startingStatus: item.status || item.startingStatus,
                          }
                );

                payload.items = finalItems;
            }

            const res = await fetch(`/api/firm-admin/transport-challans/${challan._id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });

            if (!res.ok) {
                const errData = await res.json().catch(() => ({}));
                throw new Error(errData.error || "Failed to update challan");
            }

            const newCenterName = centerOptions.find((o) => o.value === selectedCenterId)?.label;
            toast({
                title: "Success",
                description: centerChanged
                    ? `Challan now goes to ${newCenterName || "the selected service center"}. The PDF has been regenerated.`
                    : "Challan updated successfully.",
            });
            onSuccess();
            onClose();
        } catch (error: any) {
            toast({ title: "Error", description: error.message, variant: "destructive" });
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50">
            <Card className="w-full max-w-4xl max-h-[90vh] bg-gray-900 border-gray-800 text-white shadow-2xl flex flex-col">
                <CardHeader className="border-b border-gray-800 flex-shrink-0">
                    <div className="flex justify-between items-center">
                        <CardTitle className="flex items-center gap-2 text-xl">
                            <Truck className="h-6 w-6 text-blue-500" />
                            Edit Challan: {challan.challanNumber}
                        </CardTitle>
                        <Button variant="ghost" onClick={onClose}><X className="h-5 w-5" /></Button>
                    </div>
                    {isLocked && (
                        <div className="mt-2 flex items-center gap-2 text-yellow-500 text-sm bg-yellow-900/20 p-2 rounded">
                            <Lock className="h-4 w-4" />
                            <span>This challan is <strong>{challan.status.toUpperCase()}</strong>. Item list is locked. Only notes can be edited.</span>
                        </div>
                    )}
                    {!isLocked && challan.status !== "open" && isFirmAdmin && (
                        <div className="mt-2 flex items-center gap-2 text-amber-400 text-sm bg-amber-900/20 p-2 rounded">
                            <AlertTriangle className="h-4 w-4" />
                            <span>
                                Firm admin override: you can edit items after send. Already-received items stay locked until reversed from Received History.
                            </span>
                        </div>
                    )}
                </CardHeader>

                <CardContent className="p-6 space-y-6 overflow-y-auto flex-grow">

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div className="space-y-1">
                            <Label className="text-gray-400">Receiver (Service Center)</Label>
                            {canChangeCenter ? (
                                <>
                                    <Select value={selectedCenterId} onValueChange={setSelectedCenterId}>
                                        <SelectTrigger className="bg-gray-800 border-gray-700 text-white">
                                            <SelectValue placeholder="Choose a service center" />
                                        </SelectTrigger>
                                        <SelectContent className="bg-gray-800 border-gray-700 text-white">
                                            {centerOptions.map((option) => (
                                                <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                    <p className="text-xs text-gray-500">
                                        {centerChanged
                                            ? `Changing from ${challan.serviceCenterName}. The PDF is regenerated when you save.`
                                            : "Can be changed until the challan is sent."}
                                    </p>
                                </>
                            ) : (
                                <>
                                    <div className="text-lg font-medium">{challan.serviceCenterName}</div>
                                    <p className="text-xs text-gray-500">Locked once the challan has been sent.</p>
                                </>
                            )}
                        </div>
                        <div className="space-y-1">
                            <Label className="text-gray-400">Current Status</Label>
                            <div>
                                <Badge variant="outline" className="border-blue-500 text-blue-400">
                                    {challan.status.toUpperCase().replace('_', ' ')}
                                </Badge>
                            </div>
                        </div>
                    </div>

                    {/* ITEMS SECTION */}
                    <div className="space-y-4">
                        <div className="flex justify-between items-center">
                            <Label className="text-lg text-blue-400">
                                {canEditItems ? "Manage Items (Add / Remove)" : "Included Items"}
                            </Label>
                            {canEditItems && (
                                <div className="relative w-64">
                                    <Search className="absolute left-2 top-2.5 h-4 w-4 text-gray-400" />
                                    <Input
                                        placeholder="Search Stock..."
                                        value={searchTerm}
                                        onChange={e => setSearchTerm(e.target.value)}
                                        className="pl-8 bg-gray-800 border-gray-700 h-9"
                                    />
                                </div>
                            )}
                        </div>

                        {!canEditItems ? (
                            // LOCKED VIEW (Read Only List)
                            <div className="border border-gray-700 rounded-md bg-gray-800/50">
                                <Table>
                                    <TableHeader className="bg-gray-800">
                                        <TableRow className="border-gray-700">
                                            <TableHead className="text-gray-300">Product</TableHead>
                                            <TableHead className="text-gray-300">Serial No</TableHead>
                                            <TableHead className="text-gray-300">Status</TableHead>
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {challan.items.map((item: any, idx: number) => (
                                            <TableRow key={idx} className="border-gray-700">
                                                <TableCell className="text-white">
                                                    {item.productName}
                                                    <div className="text-xs text-gray-400">{item.modelNo}</div>
                                                    {item.replacementStockId ? (
                                                        <div className="text-xs text-purple-400">Replacement stock</div>
                                                    ) : (
                                                        <div className="text-xs text-blue-400">({item.customerName || 'Unknown Customer'})</div>
                                                    )}
                                                </TableCell>
                                                <TableCell className="text-gray-300">{item.serialNumber}</TableCell>
                                                <TableCell>
                                                    {item.received ?
                                                        <Badge className="bg-green-900 text-green-300">Received</Badge> :
                                                        <Badge variant="outline" className="text-gray-400">Pending</Badge>
                                                    }
                                                </TableCell>
                                            </TableRow>
                                        ))}
                                    </TableBody>
                                </Table>
                            </div>
                        ) : (
                            // EDITABLE VIEW (Stock Selection Table)
                            <div className="border border-gray-700 rounded-md max-h-[300px] overflow-y-auto">
                                <Table>
                                    <TableHeader className="bg-gray-800 sticky top-0 z-10">
                                        <TableRow className="border-gray-700 hover:bg-gray-800">
                                            <TableHead className="w-[50px]">
                                                <Checkbox
                                                    checked={stockItems.length > 0 && stockItems.every(i => selectedItemKeys.includes(getItemKey(i)))}
                                                    onCheckedChange={handleSelectAll}
                                                />
                                            </TableHead>
                                            <TableHead className="text-gray-300">Product Info</TableHead>
                                            <TableHead className="text-gray-300">Serial No</TableHead>
                                            <TableHead className="text-gray-300">RMA</TableHead>
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {isSearching ? (
                                            <TableRow><TableCell colSpan={4} className="text-center py-8">Loading Stock...</TableCell></TableRow>
                                        ) : stockItems.length === 0 ? (
                                            <TableRow><TableCell colSpan={4} className="text-center py-8 text-gray-500">No available stock found.</TableCell></TableRow>
                                        ) : (
                                            stockItems.map((item) => {
                                                const key = getItemKey(item);
                                                const isSelected = selectedItemKeys.includes(key);
                                                return (
                                                    <TableRow key={key} className={`border-gray-700 hover:bg-gray-800/50 ${isSelected ? 'bg-blue-900/10' : ''}`}>
                                                        <TableCell>
                                                            <Checkbox
                                                                checked={isSelected}
                                                                onCheckedChange={() => toggleItemSelection(item)}
                                                                disabled={!!item.received}
                                                            />
                                                        </TableCell>
                                                        <TableCell className="font-medium text-white">
                                                            {item.productName}
                                                            <div className="text-xs text-gray-400">{item.modelNo}</div>
                                                            {item.replacementStockId ? (
                                                                <div className="text-xs text-purple-400 font-semibold">
                                                                    Replacement stock{item.status === "unrepaired" ? " · unrepaired" : ""}
                                                                </div>
                                                            ) : (
                                                                <div className="text-xs text-blue-400 font-semibold">({item.customerName || 'Unknown Customer'})</div>
                                                            )}
                                                            {item.received ? (
                                                                <div className="text-xs text-emerald-400 mt-1">Received — reverse first to remove</div>
                                                            ) : null}
                                                        </TableCell>
                                                        <TableCell className="text-gray-300">
                                                            {item.serialNumber}
                                                            {item.customerNewSerial ? (
                                                                <div className="text-xs text-amber-400">
                                                                    Cust. unit: {item.customerNewSerial}
                                                                </div>
                                                            ) : null}
                                                        </TableCell>
                                                        <TableCell className="text-blue-400">{item.rmaCode || "—"}</TableCell>
                                                    </TableRow>
                                                );
                                            })
                                        )}
                                    </TableBody>
                                </Table>
                            </div>
                        )}
                        {canEditItems && (
                            <div className="text-sm text-gray-400 text-right">
                                {selectedItemKeys.length} items included in this challan
                            </div>
                        )}
                    </div>

                    <div className="space-y-2">
                        <Label>Weight</Label>
                        <Input
                            value={weight}
                            onChange={(e) => setWeight(e.target.value)}
                            placeholder="e.g. 12 kg"
                            className="bg-gray-800 border-gray-700"
                        />
                        <p className="text-xs text-gray-500">
                            This will be printed on the transport challan address page after PDF regeneration.
                        </p>
                    </div>

                    <div className="space-y-2">
                        <Label>Notes / Instructions</Label>
                        <Textarea
                            value={notes}
                            onChange={e => setNotes(e.target.value)}
                            placeholder="Update notes..."
                            className="bg-gray-800 border-gray-700 min-h-[80px]"
                        />
                    </div>
                </CardContent>

                <CardContent className="border-t border-gray-800 p-4 flex justify-end gap-3 bg-gray-900 rounded-b-lg">
                    <Button variant="ghost" onClick={onClose}>Cancel</Button>
                    <Button onClick={handleSubmit} disabled={loading} className="bg-blue-600 hover:bg-blue-700">
                        {loading ? "Saving..." : <><Save className="w-4 h-4 mr-2" /> Save Changes</>}
                    </Button>
                </CardContent>
            </Card>
        </div>
    );
}
