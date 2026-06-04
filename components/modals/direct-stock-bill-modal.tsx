"use client"

import React, { useMemo, useState } from "react";
import { X, Loader2, Receipt } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";

interface DirectStockBillModalProps {
    stockItem: {
        id: string;
        productName: string;
        model?: string;
        modelNo?: string;
        companyName?: string;
        serialNumber: string;
    };
    onClose: () => void;
    onSuccess: () => void;
}

const today = new Date().toISOString().split("T")[0];

export function DirectStockBillModal({ stockItem, onClose, onSuccess }: DirectStockBillModalProps) {
    const { toast } = useToast();
    const [loading, setLoading] = useState(false);
    const [customerName, setCustomerName] = useState("");
    const [customerPhone, setCustomerPhone] = useState("");
    const [alternatePhone, setAlternatePhone] = useState("");
    const [customerAddress, setCustomerAddress] = useState("");
    const [customerGstNumber, setCustomerGstNumber] = useState("");
    const [billDate, setBillDate] = useState(today);
    const [unitPrice, setUnitPrice] = useState("");
    const [discount, setDiscount] = useState("0");
    const [taxPercent, setTaxPercent] = useState("0");
    const [roundOff, setRoundOff] = useState("0");
    const [paymentMode, setPaymentMode] = useState("cash");
    const [paymentReference, setPaymentReference] = useState("");
    const [notes, setNotes] = useState("");

    const totalAmount = useMemo(() => {
        const price = Number(unitPrice || 0);
        const discountAmount = Number(discount || 0);
        const tax = Number(taxPercent || 0);
        const round = Number(roundOff || 0);
        const taxable = Math.max(price - discountAmount, 0);
        return taxable + ((taxable * tax) / 100) + round;
    }, [unitPrice, discount, taxPercent, roundOff]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        if (!customerName.trim() || !customerPhone.trim() || !unitPrice.trim()) {
            toast({ title: "Missing details", description: "Customer name, WhatsApp number, and price are required.", variant: "destructive" });
            return;
        }

        setLoading(true);
        try {
            const response = await fetch("/api/firm-admin/direct-stock-bills", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    stockItemId: stockItem.id,
                    customerName,
                    customerPhone,
                    alternatePhone,
                    customerAddress,
                    customerGstNumber,
                    billDate,
                    unitPrice: Number(unitPrice),
                    discount: Number(discount || 0),
                    taxPercent: Number(taxPercent || 0),
                    roundOff: Number(roundOff || 0),
                    paymentMode,
                    paymentReference,
                    notes,
                }),
            });

            const result = await response.json();
            if (!response.ok) {
                throw new Error(result.error || result.details || "Failed to create bill.");
            }

            toast({
                title: "Bill generated",
                description: result.invoiceUrl
                    ? `Bill ${result.billNumber} created and queued for WhatsApp.`
                    : `Bill ${result.billNumber} created.`,
            });
            onSuccess();
            onClose();
        } catch (error: any) {
            toast({ title: "Billing failed", description: error.message, variant: "destructive" });
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center p-4 z-[70]" onClick={onClose}>
            <Card className="w-full max-w-3xl max-h-[92vh] overflow-y-auto bg-gray-800 border-gray-700 shadow-2xl" onClick={(e) => e.stopPropagation()}>
                <CardHeader>
                    <div className="flex items-start justify-between gap-4">
                        <div>
                            <CardTitle className="text-white flex items-center gap-2">
                                <Receipt className="h-5 w-5 text-red-400" />
                                Bill Service Stock
                            </CardTitle>
                            <CardDescription className="text-gray-400">
                                Create a bill without RMA and send the invoice PDF to the customer on WhatsApp.
                            </CardDescription>
                        </div>
                        <Button variant="ghost" size="sm" onClick={onClose} className="text-white hover:bg-gray-700">
                            <X className="h-4 w-4" />
                        </Button>
                    </div>
                </CardHeader>
                <CardContent>
                    <div className="rounded-lg border border-gray-700 bg-gray-900/60 p-4 mb-5 text-sm text-gray-300">
                        <div className="font-semibold text-white">{stockItem.productName}</div>
                        <div>Model: {stockItem.model || stockItem.modelNo || "N/A"} | Company: {stockItem.companyName || "N/A"}</div>
                        <div className="font-mono text-xs mt-1">Serial No: {stockItem.serialNumber}</div>
                    </div>

                    <form onSubmit={handleSubmit} className="space-y-5">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="space-y-2">
                                <Label className="text-white">Customer Name *</Label>
                                <Input value={customerName} onChange={(e) => setCustomerName(e.target.value)} className="bg-gray-700 border-gray-600 text-white" />
                            </div>
                            <div className="space-y-2">
                                <Label className="text-white">WhatsApp Number *</Label>
                                <Input value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} placeholder="10-digit mobile number" className="bg-gray-700 border-gray-600 text-white" />
                            </div>
                            <div className="space-y-2">
                                <Label className="text-white">Alternate Phone</Label>
                                <Input value={alternatePhone} onChange={(e) => setAlternatePhone(e.target.value)} className="bg-gray-700 border-gray-600 text-white" />
                            </div>
                            <div className="space-y-2">
                                <Label className="text-white">Customer GST No.</Label>
                                <Input value={customerGstNumber} onChange={(e) => setCustomerGstNumber(e.target.value)} className="bg-gray-700 border-gray-600 text-white" />
                            </div>
                        </div>

                        <div className="space-y-2">
                            <Label className="text-white">Customer Address</Label>
                            <Textarea value={customerAddress} onChange={(e) => setCustomerAddress(e.target.value)} className="bg-gray-700 border-gray-600 text-white min-h-[80px]" />
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                            <div className="space-y-2">
                                <Label className="text-white">Bill Date</Label>
                                <Input type="date" value={billDate} onChange={(e) => setBillDate(e.target.value)} className="bg-gray-700 border-gray-600 text-white" />
                            </div>
                            <div className="space-y-2">
                                <Label className="text-white">Unit Price *</Label>
                                <Input type="number" min="0" step="0.01" value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} className="bg-gray-700 border-gray-600 text-white" />
                            </div>
                            <div className="space-y-2">
                                <Label className="text-white">Discount</Label>
                                <Input type="number" min="0" step="0.01" value={discount} onChange={(e) => setDiscount(e.target.value)} className="bg-gray-700 border-gray-600 text-white" />
                            </div>
                            <div className="space-y-2">
                                <Label className="text-white">Tax %</Label>
                                <Input type="number" min="0" step="0.01" value={taxPercent} onChange={(e) => setTaxPercent(e.target.value)} className="bg-gray-700 border-gray-600 text-white" />
                            </div>
                            <div className="space-y-2">
                                <Label className="text-white">Round Off</Label>
                                <Input type="number" step="0.01" value={roundOff} onChange={(e) => setRoundOff(e.target.value)} placeholder="Use -0.50 or 0.50" className="bg-gray-700 border-gray-600 text-white" />
                            </div>
                            <div className="space-y-2">
                                <Label className="text-white">Payment Mode</Label>
                                <Select value={paymentMode} onValueChange={setPaymentMode}>
                                    <SelectTrigger className="bg-gray-700 border-gray-600 text-white">
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent className="bg-gray-800 border-gray-600 text-white">
                                        <SelectItem value="cash">Cash</SelectItem>
                                        <SelectItem value="upi">UPI</SelectItem>
                                        <SelectItem value="card">Card</SelectItem>
                                        <SelectItem value="bank_transfer">Bank Transfer</SelectItem>
                                        <SelectItem value="e_fund_transfer">E-Fund Transfer</SelectItem>
                                        <SelectItem value="cheque">Cheque</SelectItem>
                                        <SelectItem value="credit">Credit</SelectItem>
                                        <SelectItem value="other">Other</SelectItem>
                                    </SelectContent>
                                </Select>
                            </div>
                            <div className="space-y-2">
                                <Label className="text-white">Payment Reference</Label>
                                <Input value={paymentReference} onChange={(e) => setPaymentReference(e.target.value)} className="bg-gray-700 border-gray-600 text-white" />
                            </div>
                        </div>

                        <div className="rounded-lg bg-gray-900/70 border border-gray-700 p-4 flex items-center justify-between">
                            <span className="text-gray-300">Final Amount</span>
                            <span className="text-xl font-bold text-white">Rs. {totalAmount.toFixed(2)}</span>
                        </div>

                        <div className="space-y-2">
                            <Label className="text-white">Notes</Label>
                            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} className="bg-gray-700 border-gray-600 text-white min-h-[70px]" />
                        </div>

                        <div className="flex justify-end gap-3 pt-2">
                            <Button type="button" variant="outline" onClick={onClose} className="border-gray-600 text-white hover:bg-gray-700 bg-transparent">Cancel</Button>
                            <Button type="submit" disabled={loading} className="bg-red-600 hover:bg-red-700">
                                {loading ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Generating...</> : <><Receipt className="h-4 w-4 mr-2" />Generate Bill</>}
                            </Button>
                        </div>
                    </form>
                </CardContent>
            </Card>
        </div>
    );
}
