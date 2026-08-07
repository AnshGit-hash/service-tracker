"use client"

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { X, Truck, ChevronDown, ChevronUp } from "lucide-react";
import { useToast } from "@/hooks/use-toast";

interface MarkSentTransportChallanModalProps {
    challan: any;
    onClose: () => void;
    onSubmit: (logistics: {
        mode: "courier" | "hand_carry";
        courierName?: string;
        docketNumber?: string;
        personName?: string;
        totalCourierCharge: number;
    }) => void;
}

export function MarkSentTransportChallanModal({
    challan,
    onClose,
    onSubmit,
}: MarkSentTransportChallanModalProps) {
    const { toast } = useToast();
    const [showDispatchDetails, setShowDispatchDetails] = useState(false);
    const [mode, setMode] = useState<"courier" | "hand_carry">("courier");
    const [courierName, setCourierName] = useState("");
    const [docketNumber, setDocketNumber] = useState("");
    const [personName, setPersonName] = useState("");
    const [totalCourierCharge, setTotalCourierCharge] = useState("");

    const itemCount = challan?.items?.length || 0;
    const total = Math.max(0, Number(totalCourierCharge) || 0);
    const perItem = useMemo(() => {
        if (itemCount <= 0) return 0;
        return Math.round((total * 100) / itemCount) / 100;
    }, [total, itemCount]);

    const handleSubmit = () => {
        if (showDispatchDetails && mode === "hand_carry" && !personName.trim()) {
            toast({
                title: "Person name required",
                description: "Enter who is carrying these items to the service center.",
                variant: "destructive",
            });
            return;
        }

        onSubmit({
            mode: showDispatchDetails ? mode : "courier",
            courierName: showDispatchDetails ? courierName.trim() : "",
            docketNumber: showDispatchDetails ? docketNumber.trim() : "",
            personName: showDispatchDetails ? personName.trim() : "",
            totalCourierCharge: showDispatchDetails ? total : 0,
        });
    };

    return (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50">
            <Card className="w-full max-w-lg bg-gray-900 border-gray-800 text-white shadow-2xl">
                <CardHeader className="border-b border-gray-800">
                    <div className="flex justify-between items-center">
                        <CardTitle className="flex items-center gap-2 text-xl">
                            <Truck className="h-5 w-5 text-green-500" />
                            Mark Sent — {challan.challanNumber}
                        </CardTitle>
                        <Button variant="ghost" onClick={onClose}>
                            <X className="h-5 w-5" />
                        </Button>
                    </div>
                </CardHeader>
                <CardContent className="p-6 space-y-4">
                    <p className="text-sm text-gray-400">
                        Mark this challan as sent to{" "}
                        <span className="text-white">{challan.serviceCenterName}</span>
                        {" "}({itemCount} item{itemCount === 1 ? "" : "s"}). Eligible items will move to
                        Gone for Service.
                    </p>

                    <Button
                        type="button"
                        variant="outline"
                        className="w-full justify-between border-gray-600 text-white hover:bg-gray-800"
                        onClick={() => setShowDispatchDetails((v) => !v)}
                    >
                        <span>
                            {showDispatchDetails ? "Hide" : "Add"} Courier / Hand-Carry Details
                            {showDispatchDetails && total > 0 ? ` · ₹${total.toFixed(2)}` : ""}
                        </span>
                        {showDispatchDetails ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                    </Button>

                    {showDispatchDetails && (
                        <div className="space-y-4 rounded-md border border-gray-700 bg-gray-900/50 p-3">
                            <p className="text-xs text-gray-400">
                                Optional. Courier charge is split across all items and added to each
                                customer&apos;s balance.
                            </p>

                            <div className="space-y-2">
                                <Label className="text-white">Dispatch Mode</Label>
                                <RadioGroup
                                    value={mode}
                                    onValueChange={(v) => setMode(v as "courier" | "hand_carry")}
                                    className="flex flex-col gap-2"
                                >
                                    <div className="flex items-center space-x-2">
                                        <RadioGroupItem value="courier" id="dispatch-courier" />
                                        <Label htmlFor="dispatch-courier" className="text-white">
                                            Via Courier
                                        </Label>
                                    </div>
                                    <div className="flex items-center space-x-2">
                                        <RadioGroupItem value="hand_carry" id="dispatch-hand" />
                                        <Label htmlFor="dispatch-hand" className="text-white">
                                            Hand Carry (person taking it)
                                        </Label>
                                    </div>
                                </RadioGroup>
                            </div>

                            {mode === "courier" ? (
                                <div className="space-y-3">
                                    <div className="space-y-2">
                                        <Label className="text-white">Courier Name</Label>
                                        <Input
                                            value={courierName}
                                            onChange={(e) => setCourierName(e.target.value)}
                                            placeholder="e.g. DTDC / BlueDart"
                                            className="bg-gray-800 border-gray-700 text-white"
                                        />
                                    </div>
                                    <div className="space-y-2">
                                        <Label className="text-white">Docket / Tracking No.</Label>
                                        <Input
                                            value={docketNumber}
                                            onChange={(e) => setDocketNumber(e.target.value)}
                                            placeholder="e.g. DTDC123456"
                                            className="bg-gray-800 border-gray-700 text-white"
                                        />
                                    </div>
                                    <div className="space-y-2">
                                        <Label className="text-white">Total Courier Charge (Rs.)</Label>
                                        <Input
                                            type="number"
                                            min="0"
                                            step="0.01"
                                            value={totalCourierCharge}
                                            onChange={(e) => setTotalCourierCharge(e.target.value)}
                                            placeholder="Split across all items on this challan"
                                            className="bg-gray-800 border-gray-700 text-white"
                                        />
                                    </div>
                                </div>
                            ) : (
                                <div className="space-y-3">
                                    <div className="space-y-2">
                                        <Label className="text-white">Person Name *</Label>
                                        <Input
                                            value={personName}
                                            onChange={(e) => setPersonName(e.target.value)}
                                            placeholder="Who is taking these items?"
                                            className="bg-gray-800 border-gray-700 text-white"
                                        />
                                    </div>
                                    <div className="space-y-2">
                                        <Label className="text-white">Any related charge (Rs.)</Label>
                                        <Input
                                            type="number"
                                            min="0"
                                            step="0.01"
                                            value={totalCourierCharge}
                                            onChange={(e) => setTotalCourierCharge(e.target.value)}
                                            placeholder="Optional — split across items if entered"
                                            className="bg-gray-800 border-gray-700 text-white"
                                        />
                                    </div>
                                </div>
                            )}

                            {itemCount > 0 && total > 0 && (
                                <div className="rounded-md border border-amber-700/40 bg-amber-950/20 p-3 text-sm text-amber-100">
                                    ₹{total.toFixed(2)} ÷ {itemCount} items ≈ ₹{perItem.toFixed(2)} each
                                </div>
                            )}
                        </div>
                    )}

                    <div className="flex justify-end gap-2 pt-2">
                        <Button variant="ghost" onClick={onClose}>
                            Cancel
                        </Button>
                        <Button
                            onClick={handleSubmit}
                            className="bg-green-600 hover:bg-green-700 text-white"
                        >
                            Confirm Mark Sent
                        </Button>
                    </div>
                </CardContent>
            </Card>
        </div>
    );
}
