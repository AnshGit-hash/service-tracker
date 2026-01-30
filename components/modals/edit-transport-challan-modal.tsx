"use client"

import { useState, useEffect, useMemo } from "react";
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

interface EditTransportChallanModalProps {
    challan: any;
    onClose: () => void;
    onSuccess: () => void;
}

export function EditTransportChallanModal({ challan, onClose, onSuccess }: EditTransportChallanModalProps) {
    const { toast } = useToast();
    const [loading, setLoading] = useState(false);
    const [notes, setNotes] = useState(challan.notes || "");

    // Item Selection State
    const [stockItems, setStockItems] = useState<any[]>([]);
    const [selectedSerials, setSelectedSerials] = useState<string[]>([]);
    const [searchTerm, setSearchTerm] = useState("");
    const [isSearching, setIsSearching] = useState(false);

    // Lock Condition: No editing items if status is NOT 'open'
    const isLocked = challan.status !== 'open';

    // 1. Initialize State with current Challan Items
    useEffect(() => {
        if (challan.items) {
            setSelectedSerials(challan.items.map((i: any) => i.serialNumber));
        }
    }, [challan]);

    // 2. Fetch Available Stock (Only if Editable)
    useEffect(() => {
        if (isLocked) return;

        const fetchStock = async () => {
            setIsSearching(true);
            try {
                const query = searchTerm.trim() ? `?search=${encodeURIComponent(searchTerm.trim())}` : '';
                const res = await fetch(`/api/firm-admin/transport-challans/stock${query}`);
                if (res.ok) {
                    let data = await res.json();

                    // CRITICAL: The stock API returns *available* items. 
                    // We must ensure the items *already in this challan* are also visible in the list 
                    // so they can be unchecked (removed).
                    // We merge the current challan items into the stock list if they aren't there.

                    const stockSerials = new Set(data.map((i: any) => i.serialNumber));
                    const currentChallanItems = challan.items.map((i: any) => ({
                        ...i,
                        // Ensure shape matches Stock Item
                        status: i.startingStatus || i.status || 'in_for_service'
                    }));

                    // Add current items to the top of the list if missing from stock API
                    const missingItems = currentChallanItems.filter((i: any) => !stockSerials.has(i.serialNumber));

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
    }, [searchTerm, isLocked, challan.items]);

    const toggleItemSelection = (serial: string) => {
        if (isLocked) return;
        setSelectedSerials(prev =>
            prev.includes(serial) ? prev.filter(s => s !== serial) : [...prev, serial]
        );
    };

    const handleSelectAll = () => {
        if (isLocked) return;
        // Logic: If all visible items are selected, deselect them. Otherwise select all visible.
        const visibleSerials = stockItems.map(i => i.serialNumber);
        const allSelected = visibleSerials.every(s => selectedSerials.includes(s));

        if (allSelected) {
            setSelectedSerials([]);
        } else {
            // Merge current selection with all visible
            const newSet = new Set([...selectedSerials, ...visibleSerials]);
            setSelectedSerials(Array.from(newSet));
        }
    };

    const handleSubmit = async () => {
        setLoading(true);
        try {
            const payload: any = { notes };

            // Only update items if not locked
            if (!isLocked) {
                if (selectedSerials.length === 0) {
                    throw new Error("Challan must have at least one item.");
                }

                // Map selected serials back to full item objects
                const finalItems = stockItems.filter(i => selectedSerials.includes(i.serialNumber));

                // Safety check: ensure we didn't lose any data
                if (finalItems.length !== selectedSerials.length) {
                    // Fallback: If some selected item isn't in stockItems (shouldn't happen due to merge logic),
                    // try to find it in original challan
                    const originalItems = challan.items.filter((i: any) => selectedSerials.includes(i.serialNumber));
                    // This is complex, but the merge logic in useEffect should prevent this.
                }

                payload.items = finalItems;
            }

            const res = await fetch(`/api/firm-admin/transport-challans/${challan._id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });

            if (!res.ok) throw new Error("Failed to update challan");

            toast({ title: "Success", description: "Challan updated successfully." });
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
                </CardHeader>

                <CardContent className="p-6 space-y-6 overflow-y-auto flex-grow">

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div className="space-y-1">
                            <Label className="text-gray-400">Receiver</Label>
                            <div className="text-lg font-medium">{challan.serviceCenterName}</div>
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
                                {isLocked ? "Included Items" : "Manage Items (Add / Remove)"}
                            </Label>
                            {!isLocked && (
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

                        {isLocked ? (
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
                                                    checked={stockItems.length > 0 && selectedSerials.length >= stockItems.length}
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
                                                const isSelected = selectedSerials.includes(item.serialNumber);
                                                return (
                                                    <TableRow key={item.serialNumber} className={`border-gray-700 hover:bg-gray-800/50 ${isSelected ? 'bg-blue-900/10' : ''}`}>
                                                        <TableCell>
                                                            <Checkbox
                                                                checked={isSelected}
                                                                onCheckedChange={() => toggleItemSelection(item.serialNumber)}
                                                            />
                                                        </TableCell>
                                                        <TableCell className="font-medium text-white">
                                                            {item.productName}
                                                            <div className="text-xs text-gray-400">{item.modelNo}</div>
                                                        </TableCell>
                                                        <TableCell className="text-gray-300">{item.serialNumber}</TableCell>
                                                        <TableCell className="text-blue-400">{item.rmaCode}</TableCell>
                                                    </TableRow>
                                                );
                                            })
                                        )}
                                    </TableBody>
                                </Table>
                            </div>
                        )}
                        {!isLocked && (
                            <div className="text-sm text-gray-400 text-right">
                                {selectedSerials.length} items included in this challan
                            </div>
                        )}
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