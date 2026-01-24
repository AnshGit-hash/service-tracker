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
    serviceRequestId: string;
    rmaCode: string;
    productName: string;
    modelNo: string;
    serialNumber: string;
    problemDescription: string;
    status: string;
}

interface Contact {
    _id: string;
    name: string;
    phone: string;
    address: string;
    type: string;
}

interface CreateTransportChallanModalProps {
    onClose: () => void;
    onSuccess: () => void;
}

export function CreateTransportChallanModal({ onClose, onSuccess }: CreateTransportChallanModalProps) {
    const { toast } = useToast();
    const [loading, setLoading] = useState(false);

    // Data State
    const [serviceCenters, setServiceCenters] = useState<Contact[]>([]);
    const [stockItems, setStockItems] = useState<ServiceStockItem[]>([]);
    
    // Form State
    const [selectedCenterId, setSelectedCenterId] = useState("");
    const [isNewCenter, setIsNewCenter] = useState(false);
    const [newCenterData, setNewCenterData] = useState({ name: "", phone: "", address: "" });
    const [selectedItemSerials, setSelectedItemSerials] = useState<string[]>([]);
    const [notes, setNotes] = useState("");
    const [searchTerm, setSearchTerm] = useState("");

    // Fetch Data on Mount
    useEffect(() => {
        const loadData = async () => {
            try {
                const [contactsRes, stockRes] = await Promise.all([
                    fetch('/api/firm-admin/contacts'),
                    fetch('/api/firm-admin/transport-challans/stock')
                ]);
                
                if (contactsRes.ok) {
                    const contacts: Contact[] = await contactsRes.json();
                    setServiceCenters(contacts.filter(c => c.type === 'service_center'));
                }
                if (stockRes.ok) {
                    setStockItems(await stockRes.json());
                }
            } catch (error) {
                console.error("Failed to load data", error);
            }
        };
        loadData();
    }, []);

    // Service Center Logic
    const serviceCenterOptions = useMemo(() => 
        serviceCenters.map(sc => ({ value: sc._id, label: sc.name }))
    , [serviceCenters]);

    // --- FIX: Logic updated to handle text input vs ID selection ---
    const handleCenterSelect = (input: string) => {
        // Check if the input matches an existing Service Center ID
        const existingCenter = serviceCenters.find(sc => sc._id === input);

        if (existingCenter) {
            // It is a valid existing selection
            setSelectedCenterId(input);
            setIsNewCenter(false);
        } else {
            // It is NOT an ID (it's the name text), so we treat it as creating a new one.
            // This prevents the form from closing when the combobox blurs.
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

   // Stock Logic
    // We use useMemo to prevent recalculating on every render, but you can just use the logic block inside if preferred.
    const filteredStock = useMemo(() => {
        const term = searchTerm.toLowerCase().trim();
        if (!term) return stockItems;

        // STRATEGY: Prioritize "Exact Serial" match (like a Barcode Scanner)
        
        // 1. Check if ANY item has this EXACT serial number
        const exactSerialMatches = stockItems.filter(item => 
            item.serialNumber?.toLowerCase() === term
        );

        // 2. If we found exact matches, return ONLY them (High Precision)
        if (exactSerialMatches.length > 0) {
            return exactSerialMatches;
        }

        // 3. If no exact serial found, fall back to your broad search (Broad Recall)
        return stockItems.filter(item => 
            (item.productName?.toLowerCase() || "").includes(term) ||
            (item.serialNumber?.toLowerCase() || "").includes(term) ||
            (item.rmaCode?.toLowerCase() || "").includes(term) ||
            (item.modelNo?.toLowerCase() || "").includes(term) 
        );
    }, [stockItems, searchTerm]);

    const toggleItemSelection = (serial: string) => {
        setSelectedItemSerials(prev => 
            prev.includes(serial) ? prev.filter(s => s !== serial) : [...prev, serial]
        );
    };

    const handleSelectAll = () => {
        if (selectedItemSerials.length === filteredStock.length) {
            setSelectedItemSerials([]);
        } else {
            setSelectedItemSerials(filteredStock.map(i => i.serialNumber));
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

        if (selectedItemSerials.length === 0) {
            toast({ title: "Error", description: "Please select at least one item to send.", variant: "destructive" });
            return;
        }

        setLoading(true);
        try {
            let finalCenterId = selectedCenterId;
            let finalCenterName = serviceCenters.find(c => c._id === selectedCenterId)?.name;

            // 1. Create Service Center if new
            if (isNewCenter) {
                const createRes = await fetch('/api/firm-admin/contacts', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ ...newCenterData, type: 'service_center' })
                });
                
                if (!createRes.ok) {
                    const errorData = await createRes.json();
                    throw new Error(errorData.error || "Failed to save new Service Center.");
                }
                
                const newContact = await createRes.json();
                finalCenterId = newContact._id;
                finalCenterName = newContact.name;
            }

            // 2. Create Challan
            const itemsToSend = stockItems.filter(i => selectedItemSerials.includes(i.serialNumber));
            const challanPayload = {
                serviceCenterId: finalCenterId,
                serviceCenterName: finalCenterName,
                items: itemsToSend,
                notes
            };

            const res = await fetch('/api/firm-admin/transport-challans', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(challanPayload)
            });

            if (!res.ok) {
                const errorData = await res.json();
                throw new Error(errorData.error || "Failed to generate challan.");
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
                                                onChange={e => isNewCenter && setNewCenterData({...newCenterData, name: e.target.value})}
                                                disabled={!isNewCenter}
                                                className="bg-gray-800 border-gray-600"
                                                placeholder="Service Center Name"
                                            />
                                        </div>
                                        <div className="space-y-2">
                                            <Label>Phone *</Label>
                                            <Input 
                                                value={isNewCenter ? newCenterData.phone : serviceCenters.find(c => c._id === selectedCenterId)?.phone || ''} 
                                                onChange={e => isNewCenter && setNewCenterData({...newCenterData, phone: e.target.value})}
                                                disabled={!isNewCenter}
                                                className="bg-gray-800 border-gray-600"
                                                placeholder="Contact Number"
                                            />
                                        </div>
                                        <div className="md:col-span-2 space-y-2">
                                            <Label>Address</Label>
                                            <Textarea 
                                                value={isNewCenter ? newCenterData.address : serviceCenters.find(c => c._id === selectedCenterId)?.address || ''} 
                                                onChange={e => isNewCenter && setNewCenterData({...newCenterData, address: e.target.value})}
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
                                    placeholder="Search serial, model..." 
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
                                                checked={filteredStock.length > 0 && selectedItemSerials.length === filteredStock.length}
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
                                    {filteredStock.length === 0 ? (
                                        <TableRow>
                                            <TableCell colSpan={5} className="text-center py-8 text-gray-500">
                                                No items found in 'In For Service' status.
                                            </TableCell>
                                        </TableRow>
                                    ) : (
                                        filteredStock.map((item) => (
                                            <TableRow key={item.serialNumber} className="border-gray-700 hover:bg-gray-800/50">
                                                <TableCell>
                                                    <Checkbox 
                                                        checked={selectedItemSerials.includes(item.serialNumber)}
                                                        onCheckedChange={() => toggleItemSelection(item.serialNumber)}
                                                    />
                                                </TableCell>
                                                <TableCell className="font-medium text-white">
                                                    {item.productName}
                                                    <div className="text-xs text-gray-400">{item.modelNo}</div>
                                                </TableCell>
                                                <TableCell className="text-gray-300">{item.serialNumber}</TableCell>
                                                <TableCell className="text-gray-300 max-w-[200px] truncate" title={item.problemDescription}>
                                                    {item.problemDescription}
                                                </TableCell>
                                                <TableCell className="text-blue-400">{item.rmaCode}</TableCell>
                                            </TableRow>
                                        ))
                                    )}
                                </TableBody>
                            </Table>
                        </div>
                        <div className="text-sm text-gray-400 text-right">
                            Selected: {selectedItemSerials.length} items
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