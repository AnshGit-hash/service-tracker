"use client"

import { useState, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { X, PackageCheck, Search, AlertTriangle, ChevronDown, ChevronUp } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";

interface ReceiveTransportChallanModalProps {
    sentChallans: any[];
    onClose: () => void;
    onSubmit: (payload: {
        items: any[];
        logistics: {
            mode: "courier" | "hand_carry";
            courierName?: string;
            docketNumber?: string;
            personName?: string;
            totalCourierCharge: number;
        };
    }) => void;
}

interface ItemDetails {
    action: 'repaired' | 'replaced' | 'returned_unrepaired';
    repairCost: string;
    newSerialNumber: string;
    remarks: string;
}

export function ReceiveTransportChallanModal({ sentChallans, onClose, onSubmit }: ReceiveTransportChallanModalProps) {
    const { toast } = useToast();
    const [searchTerm, setSearchTerm] = useState("");
    // Selection must be keyed by challan+serial (serial can repeat across different RMAs/challans)
    const [selectedItemKeys, setSelectedItemKeys] = useState<string[]>([]);

    // Store details for each item key (serialNumber)
    const [itemDetails, setItemDetails] = useState<Record<string, ItemDetails>>({});
    const [receiveMode, setReceiveMode] = useState<"courier" | "hand_carry">("courier");
    const [courierName, setCourierName] = useState("");
    const [docketNumber, setDocketNumber] = useState("");
    const [personName, setPersonName] = useState("");
    const [totalCourierCharge, setTotalCourierCharge] = useState("");
    const [showLogistics, setShowLogistics] = useState(false);

    const totalCharge = Math.max(0, Number(totalCourierCharge) || 0);
    const getItemKey = (item: any) => `${item.originChallanId}::${item.serialNumber}`;
    const perItemShare =
        selectedItemKeys.length > 0
            ? Math.round((totalCharge * 100) / selectedItemKeys.length) / 100
            : 0;

    // 1. Flatten items and FILTER OUT already received ones
    // This relies on the backend property 'received: true' which is now being saved
    const allReceivableItems = useMemo(() => {
        return sentChallans.flatMap(challan =>
            challan.items
                .filter((item: any) => !item.received) // Only show items NOT yet received
                .map((item: any) => ({
                    ...item,
                    challanNumber: challan.challanNumber,
                    challanUrl: challan.pdfUrl,
                    originChallanId: challan._id,
                    serviceCenterName: challan.serviceCenterName
                }))
        );
    }, [sentChallans]);

    // Matches the mobile app's unitMatchesSearch (challan_view.dart): every typed word
    // must appear somewhere across all these fields, not just serial/product/challan#.
    const filteredItems = useMemo(() => {
        const words = searchTerm.toLowerCase().split(/\s+/).filter(Boolean);
        if (words.length === 0) return allReceivableItems;
        return allReceivableItems.filter(item => {
            const haystack = ["challanNumber", "serialNumber", "productName", "modelNo", "rmaCode", "customerName", "serviceCenterName"]
                .map(k => String((item as any)[k] ?? ""))
                .join(" ")
                .toLowerCase();
            return words.every(w => haystack.includes(w));
        });
    }, [allReceivableItems, searchTerm]);

    const toggleSelection = (itemKey: string) => {
        setSelectedItemKeys(prev => {
            if (prev.includes(itemKey)) {
                return prev.filter((k) => k !== itemKey);
            } else {
                // Initialize default details when selecting if not present
                if (!itemDetails[itemKey]) {
                    setItemDetails(curr => ({
                        ...curr,
                        [itemKey]: { action: 'repaired', repairCost: "0", newSerialNumber: "", remarks: "" }
                    }));
                }
                return [...prev, itemKey];
            }
        });
    };

    const updateDetail = (itemKey: string, field: keyof ItemDetails, value: string) => {
        setItemDetails((prev) => {
            const current = prev[itemKey] || {
                action: "repaired",
                repairCost: "0",
                newSerialNumber: "",
                remarks: "",
            };
            return {
                ...prev,
                [itemKey]: { ...current, [field]: value },
            };
        });
    };

    const handleSubmit = () => {
        const selectedItems = allReceivableItems.filter((i) => selectedItemKeys.includes(getItemKey(i)));

        if (showLogistics && receiveMode === "hand_carry" && !personName.trim()) {
            toast({
                title: "Person name required",
                description: "Enter who returned these items if not sent by courier.",
                variant: "destructive",
            });
            return;
        }

        for (const item of selectedItems) {
            const key = getItemKey(item);
            const details = itemDetails[key];

            if (!details) {
                toast({
                    title: "Missing receive details",
                    description: `Please fill in the receive details for serial ${item.serialNumber}.`,
                    variant: "destructive"
                });
                return;
            }

            if (details.action === 'replaced' && !details.newSerialNumber.trim()) {
                toast({
                    title: "New serial number required",
                    description: `Please enter the new serial number for replaced item ${item.serialNumber}.`,
                    variant: "destructive"
                });
                return;
            }
        }

        // Merge the base item data with the user-entered details
        const itemsToSubmit = selectedItems
            .map((item) => {
                const key = getItemKey(item);
                return {
                    ...item,
                    ...itemDetails[key],
                };
            });

        onSubmit({
            items: itemsToSubmit,
            logistics: {
                mode: showLogistics ? receiveMode : "courier",
                courierName: showLogistics ? courierName.trim() : "",
                docketNumber: showLogistics ? docketNumber.trim() : "",
                personName: showLogistics ? personName.trim() : "",
                totalCourierCharge: showLogistics ? totalCharge : 0,
            },
        });
        onClose();
    };

    return (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50">
            <Card className="w-full max-w-5xl bg-gray-900 border-gray-800 text-white shadow-2xl max-h-[90vh] flex flex-col">
                <CardHeader className="border-b border-gray-800">
                    <div className="flex justify-between items-center">
                        <CardTitle className="flex items-center gap-2 text-xl">
                            <PackageCheck className="h-6 w-6 text-green-500" />
                            Receive Items
                        </CardTitle>
                        <Button variant="ghost" onClick={onClose}><X className="h-5 w-5" /></Button>
                    </div>
                </CardHeader>
                <CardContent className="p-6 space-y-4 overflow-hidden flex flex-col flex-1">
                    <div className="relative">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                        <Input
                            placeholder="Serial, model, RMA, challan no., customer, or service center..."
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            className="pl-9 bg-gray-800 border-gray-700 text-white"
                            autoFocus
                        />
                    </div>

                    <div className="space-y-2 shrink-0">
                        <Button
                            type="button"
                            variant="outline"
                            className="w-full justify-between border-amber-700/40 text-amber-100 hover:bg-amber-950/30"
                            onClick={() => setShowLogistics((v) => !v)}
                        >
                            <span>
                                {showLogistics ? "Hide" : "Add"} Return Courier / Hand-Carry Details
                                {showLogistics && totalCharge > 0 ? ` · ₹${totalCharge.toFixed(2)}` : ""}
                            </span>
                            {showLogistics ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                        </Button>

                        {showLogistics && (
                            <div className="rounded-md border border-amber-700/40 bg-amber-950/20 p-3 space-y-3">
                                <p className="text-xs text-amber-100/70">
                                    Optional. Courier charge is split across selected items and added to
                                    each customer&apos;s balance.
                                </p>
                                <RadioGroup
                                    value={receiveMode}
                                    onValueChange={(v) => setReceiveMode(v as "courier" | "hand_carry")}
                                    className="flex flex-col sm:flex-row gap-3"
                                >
                                    <div className="flex items-center space-x-2">
                                        <RadioGroupItem value="courier" id="recv-courier" />
                                        <Label htmlFor="recv-courier" className="text-white">Via Courier</Label>
                                    </div>
                                    <div className="flex items-center space-x-2">
                                        <RadioGroupItem value="hand_carry" id="recv-hand" />
                                        <Label htmlFor="recv-hand" className="text-white">Hand Carry</Label>
                                    </div>
                                </RadioGroup>
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                                    {receiveMode === "courier" ? (
                                        <>
                                            <div className="space-y-1">
                                                <Label className="text-xs text-gray-300">Courier Name</Label>
                                                <Input
                                                    value={courierName}
                                                    onChange={(e) => setCourierName(e.target.value)}
                                                    className="h-8 bg-gray-800 border-gray-600 text-xs"
                                                    placeholder="e.g. DTDC"
                                                />
                                            </div>
                                            <div className="space-y-1">
                                                <Label className="text-xs text-gray-300">Return Docket No.</Label>
                                                <Input
                                                    value={docketNumber}
                                                    onChange={(e) => setDocketNumber(e.target.value)}
                                                    className="h-8 bg-gray-800 border-gray-600 text-xs"
                                                />
                                            </div>
                                        </>
                                    ) : (
                                        <div className="space-y-1 md:col-span-2">
                                            <Label className="text-xs text-gray-300">Person Name *</Label>
                                            <Input
                                                value={personName}
                                                onChange={(e) => setPersonName(e.target.value)}
                                                className="h-8 bg-gray-800 border-gray-600 text-xs"
                                                placeholder="Who returned these items?"
                                            />
                                        </div>
                                    )}
                                    <div className="space-y-1">
                                        <Label className="text-xs text-gray-300">Total Courier Charge (Rs.)</Label>
                                        <Input
                                            type="number"
                                            min="0"
                                            step="0.01"
                                            value={totalCourierCharge}
                                            onChange={(e) => setTotalCourierCharge(e.target.value)}
                                            className="h-8 bg-gray-800 border-gray-600 text-xs"
                                            placeholder="Split across selected items"
                                        />
                                    </div>
                                </div>
                                {selectedItemKeys.length > 0 && totalCharge > 0 && (
                                    <p className="text-sm text-amber-100">
                                        ₹{totalCharge.toFixed(2)} ÷ {selectedItemKeys.length} selected ≈ ₹
                                        {perItemShare.toFixed(2)} each → added to customer balances
                                    </p>
                                )}
                            </div>
                        )}
                    </div>

                    <div className="border border-gray-800 rounded-md flex-1 overflow-y-auto">
                        <Table>
                            <TableHeader className="bg-gray-800/50 sticky top-0 z-10">
                                <TableRow className="border-gray-800 hover:bg-gray-800">
                                    <TableHead className="w-[50px]">Select</TableHead>
                                    <TableHead className="text-gray-300">Product Info</TableHead>
                                    <TableHead className="text-gray-300">Details</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {filteredItems.length === 0 ? (
                                    <TableRow>
                                        <TableCell colSpan={3} className="text-center py-8 text-gray-500">
                                            {searchTerm ? "No matching items found." : "No pending items to receive."}
                                        </TableCell>
                                    </TableRow>
                                ) : (
                                    filteredItems.map((item) => {
                                        const itemKey = getItemKey(item);
                                        const isSelected = selectedItemKeys.includes(itemKey);
                                        const details =
                                            itemDetails[itemKey] || { action: 'repaired', repairCost: "0", newSerialNumber: "", remarks: "" };

                                        return (
                                            <TableRow key={itemKey} className={`border-gray-800 ${isSelected ? 'bg-gray-800/40' : 'hover:bg-gray-800/50'}`}>
                                                <TableCell className="align-top pt-4">
                                                    <Checkbox
                                                        checked={isSelected}
                                                        onCheckedChange={() => toggleSelection(itemKey)}
                                                        className="border-gray-500 data-[state=checked]:bg-green-600 data-[state=checked]:border-green-600"
                                                    />
                                                </TableCell>
                                                <TableCell className="align-top pt-4 w-[30%]">
                                                    <div className="font-medium text-white">{item.productName}</div>
                                                    <div className="text-xs text-gray-400 mb-1">{item.modelNo}</div>
                                                    <Badge variant="outline" className="font-mono text-xs border-gray-600 text-gray-300">
                                                        {item.serialNumber}
                                                    </Badge>
                                                    {item.replacementStockId ? (
                                                        <div className="mt-2 text-xs text-purple-400">
                                                            Replacement stock item — no RMA is billed for this trip.
                                                        </div>
                                                    ) : item.startingStatus === 'same_day_replacement' && (
                                                        <div className="mt-2 text-xs text-emerald-400">
                                                            Returned unit will go directly into replacement stock.
                                                        </div>
                                                    )}
                                                    <div className="mt-2 text-xs text-gray-500">
                                                        From: {item.serviceCenterName}<br />
                                                        Challan: {item.challanNumber}
                                                    </div>
                                                </TableCell>
                                                <TableCell className="align-top pt-2">
                                                    {isSelected ? (
                                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-2 bg-gray-900/50 rounded border border-gray-700">
                                                            <div className="space-y-1">
                                                                <Label className="text-xs text-gray-400">Action Taken</Label>
                                                                <Select
                                                                    value={details.action}
                                                                    onValueChange={(v: any) => updateDetail(itemKey, 'action', v)}
                                                                >
                                                                    <SelectTrigger className="h-8 bg-gray-800 border-gray-600 text-xs">
                                                                        <SelectValue />
                                                                    </SelectTrigger>
                                                                    <SelectContent className="bg-gray-800 border-gray-600 text-white">
                                                                        <SelectItem value="repaired">Repaired</SelectItem>
                                                                        <SelectItem value="replaced">Replaced (Swap)</SelectItem>
                                                                        <SelectItem value="returned_unrepaired">Returned Unrepaired</SelectItem>
                                                                    </SelectContent>
                                                                </Select>
                                                            </div>

                                                            <div className="space-y-1">
                                                                <Label className="text-xs text-gray-400">Repair Cost (₹)</Label>
                                                                <Input
                                                                    type="number"
                                                                    className="h-8 bg-gray-800 border-gray-600 text-xs"
                                                                    value={details.repairCost}
                                                                    onChange={(e) => updateDetail(itemKey, 'repairCost', e.target.value)}
                                                                />
                                                            </div>

                                                            {details.action === 'replaced' && (
                                                                <div className="space-y-1 md:col-span-2">
                                                                    <Label className="text-xs text-yellow-500 flex items-center gap-1">
                                                                        <AlertTriangle className="h-3 w-3" /> New Serial Number
                                                                    </Label>
                                                                    <Input
                                                                        className="h-8 bg-gray-800 border-yellow-600/50 text-xs"
                                                                        placeholder="Scan new serial number..."
                                                                        value={details.newSerialNumber}
                                                                        onChange={(e) => updateDetail(itemKey, 'newSerialNumber', e.target.value)}
                                                                    />
                                                                </div>
                                                            )}

                                                            <div className="space-y-1 md:col-span-2">
                                                                <Label className="text-xs text-gray-400">Remarks / Note</Label>
                                                                <Textarea
                                                                    className="min-h-[40px] bg-gray-800 border-gray-600 text-xs resize-none"
                                                                    placeholder="e.g. PCB changed..."
                                                                    value={details.remarks}
                                                                    onChange={(e) => updateDetail(itemKey, 'remarks', e.target.value)}
                                                                />
                                                            </div>
                                                        </div>
                                                    ) : (
                                                        <div className="h-full flex items-center text-sm text-gray-600 italic">
                                                            Select to enter details
                                                        </div>
                                                    )}
                                                </TableCell>
                                            </TableRow>
                                        );
                                    })
                                )}
                            </TableBody>
                        </Table>
                    </div>

                    <div className="flex justify-between items-center pt-2">
                        <div className="text-sm text-gray-500">
                            {selectedItemKeys.length} items selected
                        </div>
                        <Button
                            onClick={handleSubmit}
                            disabled={selectedItemKeys.length === 0}
                            className="bg-green-600 hover:bg-green-700"
                        >
                            Receive {selectedItemKeys.length} Items
                        </Button>
                    </div>
                </CardContent>
            </Card>
        </div>
    );
}
