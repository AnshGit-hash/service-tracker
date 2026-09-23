"use client"

import { useState, useEffect, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { X, Search, Truck } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { Combobox } from "@/components/ui/combobox";

interface ServiceStockItem {
    // RMA-sourced items carry serviceRequestId/rmaCode; standalone
    // replacement-stock items being re-sent for repair carry
    // replacementStockId instead (source === 'replacement_stock').
    source?: "service_request" | "replacement_stock";
    serviceRequestId?: string;
    rmaCode?: string | null;
    replacementStockId?: string;
    productName: string;
    modelNo: string;
    serialNumber: string;
    /** Customer unit after replacement; list serial is the defective unit going to SC */
    customerNewSerial?: string;
    problemDescription: string;
    status: string; // Used to set 'startingStatus' in backend; for stock items, 'available' | 'unrepaired'
    customerName?: string | null;
}

interface Contact {
    _id: string;
    name: string;
    phone: string;
    address: string;
    email?: string;
}

interface CreateTransportChallanModalProps {
    onClose: () => void;
    onSuccess: () => void;
}

export function CreateTransportChallanModal({ onClose, onSuccess }: CreateTransportChallanModalProps) {
    const { toast } = useToast();
    const [loading, setLoading] = useState(false);
    const [isSearching, setIsSearching] = useState(false);

    // Data State
    const [serviceCenters, setServiceCenters] = useState<Contact[]>([]);
    const [stockItems, setStockItems] = useState<ServiceStockItem[]>([]);
    
    // Cache to persist items across multiple searches
    // Key: `${serviceRequestId}-${serialNumber}` -> Value: Item Object
    const [allItemsCache, setAllItemsCache] = useState<Record<string, ServiceStockItem>>({});

    // Form State
    const [selectedCenterId, setSelectedCenterId] = useState("");
    const [isNewCenter, setIsNewCenter] = useState(false);
    const [newCenterData, setNewCenterData] = useState({ name: "", phone: "", address: "" });
    
    // Store UNIQUE KEYS instead of just serial numbers
    const [selectedItemKeys, setSelectedItemKeys] = useState<string[]>([]);
    
    const [notes, setNotes] = useState("");
    const [searchTerm, setSearchTerm] = useState("");

    // Helper to generate unique key
    const getItemKey = (item: ServiceStockItem) =>
        item.source === "replacement_stock" ? `stock-${item.replacementStockId}` : `${item.serviceRequestId}-${item.serialNumber}`;

    // Fetch Contacts on Mount
    useEffect(() => {
        const loadContacts = async () => {
            try {
                const res = await fetch('/api/firm-admin/service-contacts');
                if (res.ok) {
                    const contacts: Contact[] = await res.json();
                    setServiceCenters(contacts);
                }
            } catch (error) {
                console.error("Failed to load contacts", error);
            }
        };
        loadContacts();
    }, []);

    // Fetch Stock with Debounce (Backend Search)
    useEffect(() => {
        const fetchStock = async () => {
            setIsSearching(true);
            try {
                // Pass search term to API
                const query = searchTerm.trim() ? `?search=${encodeURIComponent(searchTerm.trim())}` : '';
                const res = await fetch(`/api/firm-admin/transport-challans/stock${query}`);

                if (res.ok) {
                    const data: ServiceStockItem[] = await res.json();
                    setStockItems(data);

                    // Merge new items into cache using the UNIQUE KEY
                    setAllItemsCache(prev => {
                        const newCache = { ...prev };
                        data.forEach(item => {
                            const key = getItemKey(item);
                            newCache[key] = item;
                        });
                        return newCache;
                    });
                } else {
                    console.error("Failed to fetch stock");
                }
            } catch (error) {
                console.error("Error fetching stock", error);
            } finally {
                setIsSearching(false);
            }
        };

        const debounceTimer = setTimeout(() => {
            fetchStock();
        }, 500); // 500ms delay

        return () => clearTimeout(debounceTimer);
    }, [searchTerm]);

    // Service Center Logic
    const serviceCenterOptions = useMemo(() =>
        serviceCenters.map(sc => ({ value: sc._id, label: sc.name }))
        , [serviceCenters]);

    const handleCenterSelect = (input: string) => {
        const existingCenter = serviceCenters.find(sc => sc._id === input);
        if (existingCenter) {
            setSelectedCenterId(input);
            setIsNewCenter(false);
        } else {
            setNewCenterData(prev => ({ ...prev, name: input }));
            setIsNewCenter(true);
            setSelectedCenterId("");
        }
    };

    const handleCreateCenter = (inputValue: string) => {
        setNewCenterData({ name: inputValue, phone: "", address: "" });
        setIsNewCenter(true);
        setSelectedCenterId("");
    };

    const toggleItemSelection = (item: ServiceStockItem) => {
        const key = getItemKey(item);
        setSelectedItemKeys(prev =>
            prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]
        );
    };

    const handleSelectAll = () => {
        // Only select/deselect currently visible items
        const visibleKeys = stockItems.map(getItemKey);
        const allVisibleSelected = visibleKeys.every(k => selectedItemKeys.includes(k));

        if (allVisibleSelected) {
            // Deselect visible items
            setSelectedItemKeys(prev => prev.filter(k => !visibleKeys.includes(k)));
        } else {
            // Select all visible items (merging with existing selection)
            setSelectedItemKeys(prev => [...new Set([...prev, ...visibleKeys])]);
        }
    };

    // Submission
    const handleSubmit = async () => {
        if (!selectedCenterId && !isNewCenter) {
            toast({ title: "Error", description: "Please select a service center.", variant: "destructive" });
            return;
        }

        if (isNewCenter) {
            if (!newCenterData.name.trim() || !newCenterData.phone.trim()) {
                toast({ title: "Error", description: "Name and Phone are required for new Service Center.", variant: "destructive" });
                return;
            }
        }

        if (selectedItemKeys.length === 0) {
            toast({ title: "Error", description: "Please select at least one item to send.", variant: "destructive" });
            return;
        }

        setLoading(true);
        try {
            let finalCenterId = selectedCenterId;
            let finalCenterName = serviceCenters.find(c => c._id === selectedCenterId)?.name;

            // 1. Create Service Center if new
            if (isNewCenter) {
                const createRes = await fetch('/api/firm-admin/service-contacts', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(newCenterData)
                });

                if (!createRes.ok) {
                    const errorData = await createRes.json();
                    throw new Error(errorData.error || "Failed to save new Service Center.");
                }

                const newContact = await createRes.json();
                finalCenterId = newContact._id;
                finalCenterName = newContact.name;
            }

            // 2. Create Challan Payload
            // Retrieve full item details from the cache using the UNIQUE KEYS
            const itemsToSendRaw = selectedItemKeys
                .map(key => allItemsCache[key])
                .filter(item => item !== undefined);

            if (itemsToSendRaw.length === 0) {
                throw new Error("Could not retrieve details for selected items. Please try refreshing.");
            }

            // Explicitly map to ensure 'status' is sent.
            // The backend maps 'status' -> 'startingStatus' to handle logic for "same_day_replacement" vs "in_for_service"
            const itemsPayload = itemsToSendRaw.map(item =>
                item.source === "replacement_stock"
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
                          status: item.status, // <--- Critical: Needed for Backend Logic
                      }
            );

            const challanPayload = {
                serviceCenterId: finalCenterId,
                serviceCenterName: finalCenterName,
                items: itemsPayload,
                notes
            };

            const res = await fetch('/api/firm-admin/transport-challans', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(challanPayload)
            });

            if (!res.ok) {
                const text = await res.text();
                let message = "Failed to generate challan.";
                try {
                    const errorData = JSON.parse(text);
                    message = errorData.error || message;
                } catch {
                    if (text.trimStart().startsWith("<!DOCTYPE") || text.trimStart().startsWith("<html")) {
                        message = `Server error (${res.status}). The request may have timed out — try again.`;
                    } else if (text) {
                        message = text.slice(0, 200);
                    }
                }
                throw new Error(message);
            }

            toast({ title: "Success", description: "Transport Challan generated successfully!" });
            onSuccess();
            onClose();

        } catch (error: any) {
            console.error(error);
            toast({ title: "Error", description: error.message, variant: "destructive" });
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50">
            <Card className="w-full max-w-4xl max-h-[90vh] overflow-y-auto bg-gray-900 border-gray-800 text-white shadow-2xl">
                <CardHeader className="border-b border-gray-800">
                    <div className="flex justify-between items-center">
                        <CardTitle className="flex items-center gap-2 text-xl">
                            <Truck className="h-6 w-6 text-blue-500" />
                            Create Transport Challan
                        </CardTitle>
                        <Button variant="ghost" onClick={onClose}><X className="h-5 w-5" /></Button>
                    </div>
                </CardHeader>
                <CardContent className="p-6 space-y-8">

                    {/* Step 1: Receiver Details */}
                    <div className="space-y-4">
                        <h3 className="text-lg font-semibold text-blue-400">1. Receiver Details (Service Center)</h3>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                            <div className="space-y-2">
                                <Label>Select Service Center</Label>
                                <Combobox
                                    options={serviceCenterOptions}
                                    value={selectedCenterId}
                                    onChange={handleCenterSelect}
                                    onUnmatchedSubmit={handleCreateCenter}
                                    placeholder="Search or type new Service Center..."
                                    emptyText="Type to add a new Service Center"
                                />
                            </div>

                            {(isNewCenter || selectedCenterId) && (
                                <div className="space-y-4 md:col-span-2 bg-gray-800/50 p-4 rounded-lg border border-gray-700">
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                        <div className="space-y-2">
                                            <Label>Name *</Label>
                                            <Input
                                                value={isNewCenter ? newCenterData.name : serviceCenters.find(c => c._id === selectedCenterId)?.name || ''}
                                                onChange={e => isNewCenter && setNewCenterData({ ...newCenterData, name: e.target.value })}
                                                disabled={!isNewCenter}
                                                className="bg-gray-800 border-gray-600"
                                                placeholder="Service Center Name"
                                            />
                                        </div>
                                        <div className="space-y-2">
                                            <Label>Phone *</Label>
                                            <Input
                                                value={isNewCenter ? newCenterData.phone : serviceCenters.find(c => c._id === selectedCenterId)?.phone || ''}
                                                onChange={e => isNewCenter && setNewCenterData({ ...newCenterData, phone: e.target.value })}
                                                disabled={!isNewCenter}
                                                className="bg-gray-800 border-gray-600"
                                                placeholder="Contact Number"
                                            />
                                        </div>
                                        <div className="md:col-span-2 space-y-2">
                                            <Label>Address</Label>
                                            <Textarea
                                                value={isNewCenter ? newCenterData.address : serviceCenters.find(c => c._id === selectedCenterId)?.address || ''}
                                                onChange={e => isNewCenter && setNewCenterData({ ...newCenterData, address: e.target.value })}
                                                disabled={!isNewCenter}
                                                className="bg-gray-800 border-gray-600"
                                                rows={2}
                                                placeholder="Full Address"
                                            />
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>

                    {/* Step 2: Item Selection */}
                    <div className="space-y-4">
                        <div className="flex justify-between items-center">
                            <h3 className="text-lg font-semibold text-blue-400">2. Select Items from Stock</h3>
                            <div className="relative w-64">
                                <Search className="absolute left-2 top-2.5 h-4 w-4 text-gray-400" />
                                <Input
                                    placeholder="Search by serial number or RMA code..."
                                    value={searchTerm}
                                    onChange={e => setSearchTerm(e.target.value)}
                                    className="pl-8 bg-gray-800 border-gray-700 h-9"
                                />
                            </div>
                        </div>

                        <div className="border border-gray-700 rounded-md max-h-[300px] overflow-y-auto">
                            <Table>
                                <TableHeader className="bg-gray-800 sticky top-0">
                                    <TableRow className="border-gray-700 hover:bg-gray-800">
                                        <TableHead className="w-[50px]">
                                            <Checkbox
                                                checked={stockItems.length > 0 && stockItems.every(i => selectedItemKeys.includes(getItemKey(i)))}
                                                onCheckedChange={handleSelectAll}
                                            />
                                        </TableHead>
                                        <TableHead className="text-gray-300">Product Info</TableHead>
                                        <TableHead className="text-gray-300">Serial No</TableHead>
                                        <TableHead className="text-gray-300">Problem</TableHead>
                                        <TableHead className="text-gray-300">RMA</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {isSearching ? (
                                        <TableRow>
                                            <TableCell colSpan={5} className="text-center py-8 text-gray-500">
                                                Searching...
                                            </TableCell>
                                        </TableRow>
                                    ) : stockItems.length === 0 ? (
                                        <TableRow>
                                            <TableCell colSpan={5} className="text-center py-8 text-gray-500">
                                                No items found in Service Stock.
                                            </TableCell>
                                        </TableRow>
                                    ) : (
                                        stockItems.map((item) => {
                                            const key = getItemKey(item);
                                            return (
                                                <TableRow key={key} className="border-gray-700 hover:bg-gray-800/50">
                                                    <TableCell>
                                                        <Checkbox
                                                            checked={selectedItemKeys.includes(key)}
                                                            onCheckedChange={() => toggleItemSelection(item)}
                                                        />
                                                    </TableCell>
                                                    <TableCell className="font-medium text-white">
                                                        {item.productName}
                                                        <div className="text-xs text-gray-400">{item.modelNo}</div>
                                                        {item.source === "replacement_stock" ? (
                                                            <div className="text-xs text-purple-400 font-semibold">
                                                                Replacement stock{item.status === "unrepaired" ? " · unrepaired" : ""}
                                                            </div>
                                                        ) : (
                                                            /* CUSTOMER NAME DISPLAY */
                                                            <div className="text-xs text-blue-400 font-semibold">({item.customerName || 'Unknown Customer'})</div>
                                                        )}
                                                    </TableCell>
                                                    <TableCell className="text-gray-300">
                                                        {item.serialNumber}
                                                        {item.customerNewSerial ? (
                                                            <div className="text-xs text-amber-400">
                                                                Cust. unit: {item.customerNewSerial}
                                                            </div>
                                                        ) : null}
                                                    </TableCell>
                                                    <TableCell className="text-gray-300 max-w-[200px] truncate" title={item.problemDescription}>
                                                        {item.problemDescription}
                                                    </TableCell>
                                                    <TableCell className="text-blue-400">{item.rmaCode || "—"}</TableCell>
                                                </TableRow>
                                            );
                                        })
                                    )}
                                </TableBody>
                            </Table>
                        </div>
                        <div className="text-sm text-gray-400 text-right">
                            Selected: {selectedItemKeys.length} items
                        </div>
                    </div>

                    {/* Step 3: Notes */}
                    <div className="space-y-2">
                        <Label>Notes for Service Center (Optional)</Label>
                        <Textarea
                            value={notes}
                            onChange={e => setNotes(e.target.value)}
                            placeholder="e.g., Please prioritize the DVR repair..."
                            className="bg-gray-800 border-gray-700"
                        />
                    </div>

                    <div className="pt-4 flex justify-end gap-3 border-t border-gray-800">
                        <Button variant="ghost" onClick={onClose}>Cancel</Button>
                        <Button
                            onClick={handleSubmit}
                            disabled={loading}
                            className="bg-blue-600 hover:bg-blue-700 text-white"
                        >
                            {loading ? "Generating..." : "Generate Challan"}
                        </Button>
                    </div>

                </CardContent>
            </Card>
        </div>
    );
}
