"use client"

import { useState, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { X, CheckSquare, Square, PackageCheck, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";

interface ReceiveTransportChallanModalProps {
    sentChallans: any[];
    onClose: () => void;
    onSubmit: (selectedItems: any[]) => void;
}

export function ReceiveTransportChallanModal({ sentChallans, onClose, onSubmit }: ReceiveTransportChallanModalProps) {
    const [searchTerm, setSearchTerm] = useState("");
    const [selectedSerials, setSelectedSerials] = useState<string[]>([]);

    // 1. Flatten all items from all sent challans into one list
    // We attach the challan info to each item so we know where it came from
    const allReceivableItems = useMemo(() => {
        return sentChallans.flatMap(challan =>
            challan.items.map((item: any) => ({
                ...item,
                challanNumber: challan.challanNumber,
                challanUrl: challan.pdfUrl,
                originChallanId: challan._id,
                serviceCenterName: challan.serviceCenterName
            }))
        );
    }, [sentChallans]);

    // 2. Filter based on search
    const filteredItems = useMemo(() => {
        if (!searchTerm) return allReceivableItems;
        const lowerTerm = searchTerm.toLowerCase();
        return allReceivableItems.filter(item =>
            item.serialNumber.toLowerCase().includes(lowerTerm) ||
            item.productName.toLowerCase().includes(lowerTerm) ||
            item.challanNumber.toLowerCase().includes(lowerTerm)
        );
    }, [allReceivableItems, searchTerm]);

    const toggleSelection = (serial: string) => {
        setSelectedSerials(prev =>
            prev.includes(serial) ? prev.filter(s => s !== serial) : [...prev, serial]
        );
    };

    const toggleAll = () => {
        if (selectedSerials.length === filteredItems.length) {
            setSelectedSerials([]);
        } else {
            setSelectedSerials(filteredItems.map(i => i.serialNumber));
        }
    };

    const handleSubmit = () => {
        // Find the full item objects for the selected serials
        const itemsToSubmit = allReceivableItems.filter(i => selectedSerials.includes(i.serialNumber));
        onSubmit(itemsToSubmit);
        onClose();
    };

    return (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50">
            <Card className="w-full max-w-4xl bg-gray-900 border-gray-800 text-white shadow-2xl max-h-[90vh] flex flex-col">
                <CardHeader className="border-b border-gray-800">
                    <div className="flex justify-between items-center">
                        <CardTitle className="flex items-center gap-2 text-xl">
                            <PackageCheck className="h-6 w-6 text-green-500" />
                            Receive Items (Partial Shipment)
                        </CardTitle>
                        <Button variant="ghost" onClick={onClose}><X className="h-5 w-5" /></Button>
                    </div>
                </CardHeader>
                <CardContent className="p-6 space-y-6 overflow-hidden flex flex-col flex-1">
                    <div className="flex flex-col gap-4">
                        <p className="text-gray-400">Search for items you have physically received. These items are currently marked as "Sent".</p>

                        <div className="flex gap-4">
                            <div className="relative flex-1">
                                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                                <Input
                                    placeholder="Scan Serial Number, Model, or Challan No..."
                                    value={searchTerm}
                                    onChange={(e) => setSearchTerm(e.target.value)}
                                    className="pl-9 bg-gray-800 border-gray-700 text-white"
                                    autoFocus
                                />
                            </div>
                            <Button variant="outline" onClick={toggleAll} className="border-gray-700 text-gray-300">
                                {selectedSerials.length > 0 && selectedSerials.length === filteredItems.length ? "Deselect All" : "Select All"}
                            </Button>
                        </div>
                    </div>

                    <div className="border border-gray-800 rounded-md flex-1 overflow-y-auto">
                        <Table>
                            <TableHeader className="bg-gray-800/50 sticky top-0 z-10">
                                <TableRow className="border-gray-800 hover:bg-gray-800">
                                    <TableHead className="w-[50px]"></TableHead>
                                    <TableHead className="text-gray-300">Serial No</TableHead>
                                    <TableHead className="text-gray-300">Product</TableHead>
                                    <TableHead className="text-gray-300">Origin Challan</TableHead>
                                    <TableHead className="text-gray-300">Service Center</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {filteredItems.length === 0 ? (
                                    <TableRow>
                                        <TableCell colSpan={5} className="text-center py-8 text-gray-500">
                                            {searchTerm ? "No matching items found." : "No items currently pending receipt."}
                                        </TableCell>
                                    </TableRow>
                                ) : (
                                    filteredItems.map((item) => (
                                        <TableRow key={item.serialNumber} className="border-gray-800 hover:bg-gray-800/50">
                                            <TableCell>
                                                <Checkbox
                                                    checked={selectedSerials.includes(item.serialNumber)}
                                                    onCheckedChange={() => toggleSelection(item.serialNumber)}
                                                    className="border-gray-500 data-[state=checked]:bg-green-600 data-[state=checked]:border-green-600"
                                                />
                                            </TableCell>
                                            <TableCell className="text-white font-mono">{item.serialNumber}</TableCell>
                                            <TableCell>
                                                <div className="font-medium text-gray-300">{item.productName}</div>
                                                <div className="text-xs text-gray-500">{item.modelNo}</div>
                                            </TableCell>
                                            <TableCell>
                                                <Badge variant="outline" className="border-gray-700 text-gray-400">
                                                    {item.challanNumber}
                                                </Badge>
                                            </TableCell>
                                            <TableCell className="text-gray-400 text-sm">{item.serviceCenterName}</TableCell>
                                        </TableRow>
                                    ))
                                )}
                            </TableBody>
                        </Table>
                    </div>

                    <div className="flex justify-between items-center pt-2">
                        <div className="text-sm text-gray-500">
                            {selectedSerials.length} items selected
                        </div>
                        <Button
                            onClick={handleSubmit}
                            disabled={selectedSerials.length === 0}
                            className="bg-green-600 hover:bg-green-700"
                        >
                            Mark as Received
                        </Button>
                    </div>
                </CardContent>
            </Card>
        </div>
    );
}