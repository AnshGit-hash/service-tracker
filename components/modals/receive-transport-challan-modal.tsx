"use client"

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { X, CheckSquare, Square, PackageCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";

interface ReceiveTransportChallanModalProps {
    challan: any;
    onClose: () => void;
    onSubmit: (selectedSerials: string[]) => void;
}

export function ReceiveTransportChallanModal({ challan, onClose, onSubmit }: ReceiveTransportChallanModalProps) {
    // Filter only items that are currently "gone_for_service". 
    // We shouldn't receive items that are already closed or back.
    const receivableItems = challan.items;

    // Default: Select all items that are pending return
    const [selectedSerials, setSelectedSerials] = useState<string[]>(
        receivableItems.map((i: any) => i.serialNumber)
    );

    const toggleSelection = (serial: string) => {
        setSelectedSerials(prev =>
            prev.includes(serial) ? prev.filter(s => s !== serial) : [...prev, serial]
        );
    };

    const toggleAll = () => {
        if (selectedSerials.length === receivableItems.length) {
            setSelectedSerials([]);
        } else {
            setSelectedSerials(receivableItems.map((i: any) => i.serialNumber));
        }
    };

    const handleSubmit = () => {
        onSubmit(selectedSerials);
        onClose();
    };

    return (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50">
            <Card className="w-full max-w-3xl bg-gray-900 border-gray-800 text-white shadow-2xl max-h-[90vh] flex flex-col">
                <CardHeader className="border-b border-gray-800">
                    <div className="flex justify-between items-center">
                        <CardTitle className="flex items-center gap-2 text-xl">
                            <PackageCheck className="h-6 w-6 text-green-500" />
                            Receive Items from Challan: {challan.challanNumber}
                        </CardTitle>
                        <Button variant="ghost" onClick={onClose}><X className="h-5 w-5" /></Button>
                    </div>
                </CardHeader>
                <CardContent className="p-6 space-y-6 overflow-y-auto flex-1">
                    <div className="flex justify-between items-center">
                        <p className="text-gray-400">Select the items you have physically received back from <strong>{challan.serviceCenterName}</strong>.</p>
                        <Button variant="outline" size="sm" onClick={toggleAll} className="border-gray-700 text-gray-300">
                            {selectedSerials.length === receivableItems.length ? <CheckSquare className="h-4 w-4 mr-2" /> : <Square className="h-4 w-4 mr-2" />}
                            {selectedSerials.length === receivableItems.length ? "Deselect All" : "Select All"}
                        </Button>
                    </div>

                    <div className="border border-gray-800 rounded-md">
                        <Table>
                            <TableHeader className="bg-gray-800/50">
                                <TableRow className="border-gray-800 hover:bg-gray-800">
                                    <TableHead className="w-[50px]"></TableHead>
                                    <TableHead className="text-gray-300">Product</TableHead>
                                    <TableHead className="text-gray-300">Serial No</TableHead>
                                    <TableHead className="text-gray-300">Problem</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {receivableItems.map((item: any) => (
                                    <TableRow key={item.serialNumber} className="border-gray-800 hover:bg-gray-800/50">
                                        <TableCell>
                                            <Checkbox
                                                checked={selectedSerials.includes(item.serialNumber)}
                                                onCheckedChange={() => toggleSelection(item.serialNumber)}
                                                className="border-gray-500 data-[state=checked]:bg-green-600 data-[state=checked]:border-green-600"
                                            />
                                        </TableCell>
                                        <TableCell>
                                            <div className="font-medium text-white">{item.productName}</div>
                                            <div className="text-xs text-gray-500">{item.modelNo}</div>
                                        </TableCell>
                                        <TableCell className="text-gray-300 font-mono">{item.serialNumber}</TableCell>
                                        <TableCell className="text-gray-400 text-sm max-w-[200px] truncate">{item.problemDescription}</TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </div>

                    <div className="flex justify-end pt-2">
                        <Button
                            onClick={handleSubmit}
                            disabled={selectedSerials.length === 0}
                            className="bg-green-600 hover:bg-green-700"
                        >
                            Receive {selectedSerials.length} Items
                        </Button>
                    </div>
                </CardContent>
            </Card>
        </div>
    );
}