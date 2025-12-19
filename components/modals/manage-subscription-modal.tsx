"use client"

import React, { useState, useEffect } from "react";
import { X, Loader2, Receipt, Settings, CheckCircle, Download, ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { useToast } from "@/hooks/use-toast";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

interface FirmOrServiceCenter {
    id: string;
    name: string;
    subscriptionTier: 'basic' | 'advanced';
    subscriptionExpiryDate?: string;
    enableWhatsApp?: boolean;
    accessibleTallyCollections?: string[];
}

interface ManageSubscriptionModalProps {
    firm: FirmOrServiceCenter;
    onClose: () => void;
    onSubmit: () => void;
}

const formatDateForInput = (date: Date | undefined): string => {
    if (!date) return "";
    const adjustedDate = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    return adjustedDate.toISOString().split('T')[0];
};

export function ManageSubscriptionModal({ firm, onClose, onSubmit }: ManageSubscriptionModalProps) {
    const { toast } = useToast();
    const [loading, setLoading] = useState(false);
    const [activeTab, setActiveTab] = useState("settings");

    // Settings State
    const [tier, setTier] = useState<'basic' | 'advanced'>(firm.subscriptionTier);
    const [expiryDateString, setExpiryDateString] = useState<string>(
        firm.subscriptionExpiryDate ? formatDateForInput(new Date(firm.subscriptionExpiryDate)) : ""
    );
    const [enableWhatsApp, setEnableWhatsApp] = useState<boolean>(firm.enableWhatsApp || false);
    const [loadingTally, setLoadingTally] = useState(true);
    const [allTallyCollections, setAllTallyCollections] = useState<string[]>([]);
    const [selectedTallyCollections, setSelectedTallyCollections] = useState<Record<string, boolean>>(
        (firm.accessibleTallyCollections || []).reduce((acc, collectionName) => {
            acc[collectionName] = true;
            return acc;
        }, {} as Record<string, boolean>)
    );

    // Payment State
    const [paymentAmount, setPaymentAmount] = useState("");
    const [paymentMode, setPaymentMode] = useState("cash");
    const [bankTxnId, setBankTxnId] = useState("");
    const [durationMonths, setDurationMonths] = useState("12");
    
    // Success State
    const [paymentSuccess, setPaymentSuccess] = useState(false);
    const [generatedReceiptUrl, setGeneratedReceiptUrl] = useState<string | null>(null);

    useEffect(() => {
        const fetchTallyCollections = async () => {
            setLoadingTally(true);
            try {
                const res = await fetch("/api/master-admin/tally-collections");
                if (res.ok) {
                    const collections: string[] = await res.json();
                    setAllTallyCollections(collections.sort());
                }
            } catch (error) {
                console.error(error);
            } finally {
                setLoadingTally(false);
            }
        };
        fetchTallyCollections();
    }, []);

    const handleSettingsSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        try {
            let expiryDateISO: string | null = null;
            if (expiryDateString) {
                const dateParts = expiryDateString.split('-').map(Number);
                if (dateParts.length === 3) {
                    expiryDateISO = new Date(Date.UTC(dateParts[0], dateParts[1] - 1, dateParts[2])).toISOString();
                }
            }

            const accessibleTallyCollections = Object.entries(selectedTallyCollections)
                .filter(([_, isSelected]) => isSelected)
                .map(([collectionName, _]) => collectionName);

            const payload = {
                subscriptionTier: tier,
                subscriptionExpiryDate: expiryDateISO,
                enableWhatsApp: enableWhatsApp,
                accessibleTallyCollections: accessibleTallyCollections,
            };

            const response = await fetch(`/api/master-admin/firms/${firm.id}/subscription`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
            });

            if (response.ok) {
                toast({ title: "Success", description: "Settings updated successfully." });
                onSubmit();
                onClose();
            } else {
                throw new Error("Failed to update settings");
            }
        } catch (error: any) {
            toast({ title: "Error", description: error.message, variant: "destructive" });
        } finally {
            setLoading(false);
        }
    };

    const handlePaymentSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        try {
            const payload = {
                firmId: firm.id,
                amount: paymentAmount,
                paymentMode,
                bankTransactionId: bankTxnId,
                durationMonths
            };

            const response = await fetch("/api/master-admin/transactions", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload)
            });

            if (response.ok) {
                const data = await response.json();
                
                // 1. Refresh background data
                onSubmit(); 
                
                // 2. Set success state instead of closing
                setGeneratedReceiptUrl(data.receiptUrl);
                setPaymentSuccess(true);
                
                // 3. Try to auto-open receipt (might be blocked by popup blocker)
                if(data.receiptUrl) {
                    window.open(data.receiptUrl, '_blank');
                }
                
                toast({ title: "Success", description: "Payment recorded successfully." });
            } else {
                const err = await response.json();
                throw new Error(err.error || "Failed to record payment");
            }
        } catch (error: any) {
            toast({ title: "Error", description: error.message, variant: "destructive" });
        } finally {
            setLoading(false);
        }
    };

    const resetPaymentForm = () => {
        setPaymentSuccess(false);
        setGeneratedReceiptUrl(null);
        setPaymentAmount("");
        setBankTxnId("");
        setPaymentMode("cash");
    };

    const handleKeyDown = (event: React.KeyboardEvent) => {
        if (event.key === 'Escape') {
            onClose();
        }
    };

    // --- FIX: Strict Backdrop Click Handler ---
    const handleBackdropClick = (e: React.MouseEvent) => {
        // Only close if the target is the backdrop itself (not the card or its children)
        if (e.target === e.currentTarget) {
            onClose();
        }
    };

    return (
        <div 
            className="fixed inset-0 bg-black bg-opacity-60 flex items-center justify-center p-4 z-50" 
            onClick={handleBackdropClick} 
            onKeyDown={handleKeyDown}
        >
            <Card 
                className="w-full max-w-md bg-gray-800 border-gray-700 max-h-[90vh] flex flex-col shadow-xl" 
                onClick={(e) => e.stopPropagation()} // Extra safety
            >
                <CardHeader className="pb-2">
                    <div className="flex justify-between items-center">
                        <div>
                            <CardTitle className="text-white">Manage Firm</CardTitle>
                            <CardDescription className="text-gray-400">For {firm.name}</CardDescription>
                        </div>
                        <Button variant="ghost" size="sm" onClick={onClose} className="text-white hover:bg-gray-700">
                            <X className="h-4 w-4" />
                        </Button>
                    </div>
                </CardHeader>
                <CardContent className="flex-grow overflow-y-auto">
                    {paymentSuccess ? (
                        <div className="flex flex-col items-center justify-center py-8 space-y-6 animate-in fade-in zoom-in duration-300">
                            <div className="rounded-full bg-green-900/30 p-4">
                                <CheckCircle className="h-16 w-16 text-green-500" />
                            </div>
                            <div className="text-center space-y-2">
                                <h3 className="text-2xl font-bold text-white">Payment Recorded!</h3>
                                <p className="text-gray-400">The subscription has been extended.</p>
                            </div>
                            
                            <div className="flex flex-col w-full gap-3 pt-4">
                                {generatedReceiptUrl && (
                                    <Button 
                                        className="w-full bg-blue-600 hover:bg-blue-700" 
                                        onClick={() => window.open(generatedReceiptUrl, '_blank')}
                                    >
                                        <Download className="h-4 w-4 mr-2"/> Download Receipt
                                    </Button>
                                )}
                                <Button 
                                    variant="outline" 
                                    className="w-full border-gray-600 text-white hover:bg-gray-700 bg-transparent"
                                    onClick={resetPaymentForm}
                                >
                                    <ArrowLeft className="h-4 w-4 mr-2"/> Record Another Payment
                                </Button>
                                <Button 
                                    variant="ghost" 
                                    className="w-full text-gray-400 hover:text-white"
                                    onClick={onClose}
                                >
                                    Close
                                </Button>
                            </div>
                        </div>
                    ) : (
                        <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
                            <TabsList className="grid w-full grid-cols-2 bg-gray-900">
                                <TabsTrigger value="settings" className="data-[state=active]:bg-gray-700 data-[state=active]:text-white">
                                    <Settings className="h-4 w-4 mr-2"/> Settings
                                </TabsTrigger>
                                <TabsTrigger value="payment" className="data-[state=active]:bg-green-700 data-[state=active]:text-white">
                                    <Receipt className="h-4 w-4 mr-2"/> Record Payment
                                </TabsTrigger>
                            </TabsList>

                            {/* Settings Tab */}
                            <TabsContent value="settings">
                                <form onSubmit={handleSettingsSubmit} className="space-y-4 mt-4">
                                    <div className="space-y-2">
                                        <Label className="text-white">Subscription Tier</Label>
                                        <Select value={tier} onValueChange={(v: any) => setTier(v)}>
                                            <SelectTrigger className="bg-gray-700 border-gray-600 text-white"><SelectValue /></SelectTrigger>
                                            <SelectContent className="bg-gray-800 border-gray-600 text-white">
                                                <SelectItem value="basic">Basic</SelectItem>
                                                <SelectItem value="advanced">Advanced</SelectItem>
                                            </SelectContent>
                                        </Select>
                                    </div>
                                    <div className="space-y-2">
                                        <Label className="text-white">Expiry Date</Label>
                                        <Input type="date" value={expiryDateString} onChange={(e) => setExpiryDateString(e.target.value)} className="bg-gray-700 border-gray-600 text-white" />
                                    </div>
                                    <div className="flex items-center justify-between pt-2">
                                        <Label className="text-white">Enable WhatsApp</Label>
                                        <Switch checked={enableWhatsApp} onCheckedChange={setEnableWhatsApp} />
                                    </div>
                                    <div className="space-y-2 pt-2 border-t border-gray-700">
                                        <Label className="text-white">Tally Access</Label>
                                        <ScrollArea className="h-32 rounded-md border border-gray-700 bg-gray-900 p-2">
                                            {allTallyCollections.length > 0 ? (
                                                allTallyCollections.map(name => (
                                                    <div key={name} className="flex items-center space-x-2 p-1.5">
                                                        <Checkbox id={`tally-${name}`} checked={!!selectedTallyCollections[name]} onCheckedChange={(c) => setSelectedTallyCollections(prev => ({...prev, [name]: !!c}))} className="border-gray-500" />
                                                        <Label htmlFor={`tally-${name}`} className="text-sm text-gray-300">{name}</Label>
                                                    </div>
                                                ))
                                            ) : (
                                                <p className="text-sm text-gray-500 text-center p-4">No Tally collections found.</p>
                                            )}
                                        </ScrollArea>
                                    </div>
                                    <Button type="submit" disabled={loading} className="w-full bg-blue-600 hover:bg-blue-700 mt-4">{loading ? <Loader2 className="animate-spin h-4 w-4"/> : "Save Settings"}</Button>
                                </form>
                            </TabsContent>

                            {/* Payment Tab */}
                            <TabsContent value="payment">
                                <form onSubmit={handlePaymentSubmit} className="space-y-4 mt-4">
                                    <div className="grid grid-cols-2 gap-4">
                                        <div className="space-y-2">
                                            <Label className="text-white">Amount (INR)</Label>
                                            <Input type="number" required value={paymentAmount} onChange={e => setPaymentAmount(e.target.value)} className="bg-gray-700 border-gray-600 text-white" />
                                        </div>
                                        <div className="space-y-2">
                                            <Label className="text-white">Duration (Months)</Label>
                                            <Select value={durationMonths} onValueChange={setDurationMonths}>
                                                <SelectTrigger className="bg-gray-700 border-gray-600 text-white"><SelectValue /></SelectTrigger>
                                                <SelectContent className="bg-gray-800 border-gray-600 text-white">
                                                    <SelectItem value="1">1 Month</SelectItem>
                                                    <SelectItem value="6">6 Months</SelectItem>
                                                    <SelectItem value="12">1 Year</SelectItem>
                                                    <SelectItem value="24">2 Years</SelectItem>
                                                </SelectContent>
                                            </Select>
                                        </div>
                                    </div>
                                    <div className="space-y-2">
                                        <Label className="text-white">Payment Mode</Label>
                                        <Select value={paymentMode} onValueChange={setPaymentMode}>
                                            <SelectTrigger className="bg-gray-700 border-gray-600 text-white"><SelectValue /></SelectTrigger>
                                            <SelectContent className="bg-gray-800 border-gray-600 text-white">
                                                <SelectItem value="cash">Cash</SelectItem>
                                                <SelectItem value="online">Online</SelectItem>
                                                <SelectItem value="bank_transfer">Bank Transfer</SelectItem>
                                            </SelectContent>
                                        </Select>
                                    </div>
                                    {paymentMode !== 'cash' && (
                                        <div className="space-y-2">
                                            <Label className="text-white">Bank Transaction ID</Label>
                                            <Input value={bankTxnId} onChange={e => setBankTxnId(e.target.value)} className="bg-gray-700 border-gray-600 text-white" placeholder="e.g. UPI Ref No." />
                                        </div>
                                    )}
                                    <Button type="submit" disabled={loading} className="w-full bg-green-600 hover:bg-green-700 mt-4">
                                        {loading ? <Loader2 className="animate-spin h-4 w-4"/> : "Record Payment & Generate Receipt"}
                                    </Button>
                                </form>
                            </TabsContent>
                        </Tabs>
                    )}
                </CardContent>
            </Card>
        </div>
    );
}