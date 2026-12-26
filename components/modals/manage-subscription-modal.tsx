"use client";

// Master admin: manage one firm (or service center).
// Firms: "Plan and features" (plan template, 20 feature switches, limits, renewal, history), "Payments" and "Tally".
// WhatsApp is now the "WhatsApp Notifications" switch under Plan and features; Tally collections stay a firm setting.
// Service centers have no plan: they get a small settings form (end date, Tally) and Payments.

import React, { useEffect, useState } from "react";
import { Loader2, Receipt, Settings, CheckCircle, Download, ArrowLeft, Layers, Database } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { useToast } from "@/hooks/use-toast";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { FirmPlanPanel } from "@/components/master-admin/firm-plan-panel";
import { masterAdminApi } from "@/components/master-admin/api";
import { TallyConnectionPanel } from "@/components/tally/tally-connection-panel";

interface FirmOrServiceCenter {
    id: string;
    name: string;
    subscriptionExpiryDate?: string;
    accessibleTallyCollections?: string[];
}

interface ManageSubscriptionModalProps {
    firm: FirmOrServiceCenter;
    /** "firm" (default) gets the plan flow; "service-center" keeps the old settings form. */
    kind?: "firm" | "service-center";
    onClose: () => void;
    onSubmit: () => void;
}

const formatDateForInput = (date: Date | undefined): string => {
    if (!date) return "";
    const adjustedDate = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    return adjustedDate.toISOString().split('T')[0];
};

const inputCls = "bg-gray-700 border-gray-600 text-white";

/** Tally collections picker shared by the firm "Tally" tab and the service-center settings form. */
function useTallyCollections(initial: string[] | undefined) {
    const [loadingTally, setLoadingTally] = useState(true);
    const [all, setAll] = useState<string[]>([]);
    const [selected, setSelected] = useState<Record<string, boolean>>(
        (initial || []).reduce((acc, name) => { acc[name] = true; return acc; }, {} as Record<string, boolean>)
    );
    useEffect(() => {
        (async () => {
            setLoadingTally(true);
            try {
                const res = await fetch("/api/master-admin/tally-collections");
                if (res.ok) setAll(((await res.json()) as string[]).sort());
            } catch (error) { console.error(error); }
            finally { setLoadingTally(false); }
        })();
    }, []);
    const chosen = Object.entries(selected).filter(([, v]) => v).map(([k]) => k);
    /** The connector has just been pointed at this collection, and the server has given the firm access to it. */
    const add = (name: string) => {
        setAll((names) => (names.includes(name) ? names : [...names, name].sort()));
        setSelected((prev) => ({ ...prev, [name]: true }));
    };
    return { loadingTally, all, selected, setSelected, chosen, add };
}

function TallyPicker({ t }: { t: ReturnType<typeof useTallyCollections> }) {
    return (
        <ScrollArea className="h-40 rounded-md border border-gray-700 bg-gray-900 p-2">
            {t.loadingTally ? <p className="text-sm text-gray-400 text-center p-4">Loading...</p> : t.all.length > 0 ? (
                t.all.map(name => (
                    <div key={name} className="flex items-center space-x-2 p-1.5">
                        <Checkbox id={`tally-${name}`} checked={!!t.selected[name]} onCheckedChange={(c) => t.setSelected(prev => ({ ...prev, [name]: !!c }))} className="border-gray-400" />
                        <Label htmlFor={`tally-${name}`} className="text-sm text-gray-200">{name}</Label>
                    </div>
                ))
            ) : <p className="text-sm text-gray-400 text-center p-4">No Tally collections found.</p>}
        </ScrollArea>
    );
}

export function ManageSubscriptionModal({ firm, kind = "firm", onClose, onSubmit }: ManageSubscriptionModalProps) {
    const { toast } = useToast();
    const isFirm = kind === "firm";
    const [loading, setLoading] = useState(false);
    const [activeTab, setActiveTab] = useState(isFirm ? "plan" : "settings");

    // Tally (firm tab and service-center settings)
    const tally = useTallyCollections(firm.accessibleTallyCollections);

    // Service-center settings: only the end date and the Tally list. Service centers have no plan, so no tier or WhatsApp switch.
    const [expiryDateString, setExpiryDateString] = useState<string>(
        firm.subscriptionExpiryDate ? formatDateForInput(new Date(firm.subscriptionExpiryDate)) : ""
    );

    // Payment State
    const [paymentAmount, setPaymentAmount] = useState("");
    const [paymentMode, setPaymentMode] = useState("cash");
    const [bankTxnId, setBankTxnId] = useState("");
    const [durationMonths, setDurationMonths] = useState("12");
    const [paymentSuccess, setPaymentSuccess] = useState(false);
    const [generatedReceiptUrl, setGeneratedReceiptUrl] = useState<string | null>(null);

    /** Firm Tally tab: only the collections are sent (the /subscription adapter leaves omitted fields alone). */
    const handleTallySubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        try {
            await masterAdminApi.saveTallySettings(firm.id, { accessibleTallyCollections: tally.chosen });
            toast({ title: "Success", description: "Tally collections saved." });
            onSubmit();
        } catch (error) {
            toast({ title: "Error", description: error instanceof Error ? error.message : "Failed to update settings", variant: "destructive" });
        } finally { setLoading(false); }
    };

    /** Service-center settings: the end date and the Tally list, saved together or not at all. */
    const handleSettingsSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        try {
            let expiryDateISO: string | null = null;
            if (expiryDateString) {
                const dateParts = expiryDateString.split('-').map(Number);
                if (dateParts.length === 3) expiryDateISO = new Date(Date.UTC(dateParts[0], dateParts[1] - 1, dateParts[2])).toISOString();
            }
            const response = await fetch(`/api/master-admin/firms/${firm.id}/subscription`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ subscriptionExpiryDate: expiryDateISO, accessibleTallyCollections: tally.chosen }),
            });
            if (response.ok) {
                toast({ title: "Success", description: "Settings updated successfully." });
                onSubmit();
                onClose();
            } else throw new Error("Failed to update settings");
        } catch (error) {
            toast({ title: "Error", description: error instanceof Error ? error.message : "Something went wrong", variant: "destructive" });
        } finally { setLoading(false); }
    };

    const handlePaymentSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        try {
            const response = await fetch("/api/master-admin/transactions", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ firmId: firm.id, amount: paymentAmount, paymentMode, bankTransactionId: bankTxnId, durationMonths }),
            });
            if (response.ok) {
                const data = await response.json();
                onSubmit();
                setGeneratedReceiptUrl(data.receiptUrl);
                setPaymentSuccess(true);
                if (data.receiptUrl) window.open(data.receiptUrl, '_blank');
                toast({ title: "Success", description: "Payment recorded successfully." });
            } else {
                const err = await response.json();
                throw new Error(err.error || "Failed to record payment");
            }
        } catch (error) {
            toast({ title: "Error", description: error instanceof Error ? error.message : "Something went wrong", variant: "destructive" });
        } finally { setLoading(false); }
    };

    const resetPaymentForm = () => {
        setPaymentSuccess(false);
        setGeneratedReceiptUrl(null);
        setPaymentAmount("");
        setBankTxnId("");
        setPaymentMode("cash");
    };

    const paymentTab = paymentSuccess ? (
        <div className="flex flex-col items-center justify-center py-8 space-y-6">
            <div className="rounded-full bg-green-900/30 p-4"><CheckCircle className="h-16 w-16 text-green-500" aria-hidden /></div>
            <div className="text-center space-y-2">
                <h3 className="text-2xl font-bold text-white">Payment Recorded!</h3>
                <p className="text-gray-300">The end date has been extended. No user was changed.</p>
            </div>
            <div className="flex flex-col w-full max-w-sm gap-3 pt-4">
                {generatedReceiptUrl && <Button className="w-full bg-blue-600 hover:bg-blue-700 text-white" onClick={() => window.open(generatedReceiptUrl, '_blank')}><Download className="h-4 w-4 mr-2" />Download Receipt</Button>}
                <Button variant="outline" className="w-full border-gray-600 text-white hover:bg-gray-700 bg-transparent" onClick={resetPaymentForm}><ArrowLeft className="h-4 w-4 mr-2" />Record Another Payment</Button>
            </div>
        </div>
    ) : (
        <form onSubmit={handlePaymentSubmit} className="space-y-4 mt-4 max-w-lg">
            <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2"><Label htmlFor="pay-amt" className="text-white">Amount (INR)</Label><Input id="pay-amt" type="number" required value={paymentAmount} onChange={e => setPaymentAmount(e.target.value)} className={inputCls} /></div>
                <div className="space-y-2"><Label htmlFor="pay-dur" className="text-white">Duration (Months)</Label>
                    <Select value={durationMonths} onValueChange={setDurationMonths}>
                        <SelectTrigger id="pay-dur" className={inputCls}><SelectValue /></SelectTrigger>
                        <SelectContent className="bg-gray-800 border-gray-600 text-white">
                            <SelectItem value="1">1 Month</SelectItem><SelectItem value="6">6 Months</SelectItem><SelectItem value="12">1 Year</SelectItem><SelectItem value="24">2 Years</SelectItem>
                        </SelectContent>
                    </Select>
                </div>
            </div>
            <div className="space-y-2"><Label htmlFor="pay-mode" className="text-white">Payment Mode</Label>
                <Select value={paymentMode} onValueChange={setPaymentMode}>
                    <SelectTrigger id="pay-mode" className={inputCls}><SelectValue /></SelectTrigger>
                    <SelectContent className="bg-gray-800 border-gray-600 text-white"><SelectItem value="cash">Cash</SelectItem><SelectItem value="online">Online</SelectItem><SelectItem value="bank_transfer">Bank Transfer</SelectItem></SelectContent>
                </Select>
            </div>
            {paymentMode !== 'cash' && (
                <div className="space-y-2"><Label htmlFor="pay-ref" className="text-white">Bank Transaction ID</Label><Input id="pay-ref" value={bankTxnId} onChange={e => setBankTxnId(e.target.value)} className={inputCls} placeholder="e.g. UPI Ref No." /></div>
            )}
            <Button type="submit" disabled={loading} className="w-full bg-red-600 hover:bg-red-700 text-white mt-4">{loading ? <Loader2 className="animate-spin h-4 w-4" /> : "Record Payment & Generate Receipt"}</Button>
        </form>
    );

    return (
        <Dialog open onOpenChange={(o) => !o && onClose()}>
            <DialogContent className={`bg-gray-800 border-gray-700 text-white max-h-[92vh] overflow-y-auto ${isFirm ? "max-w-5xl" : "max-w-md"}`}>
                <DialogHeader>
                    <DialogTitle>{isFirm ? "Plan and access" : "Manage Service Center"}</DialogTitle>
                    <DialogDescription className="text-gray-400">For {firm.name}</DialogDescription>
                </DialogHeader>
                <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
                    <TabsList className={`grid w-full bg-gray-900 ${isFirm ? "grid-cols-3" : "grid-cols-2"}`}>
                        {isFirm ? (
                            <>
                                <TabsTrigger value="plan" className="data-[state=active]:bg-red-600 data-[state=active]:text-white"><Layers className="h-4 w-4 mr-2" />Plan and features</TabsTrigger>
                                <TabsTrigger value="payment" className="data-[state=active]:bg-red-600 data-[state=active]:text-white"><Receipt className="h-4 w-4 mr-2" />Payments</TabsTrigger>
                                <TabsTrigger value="tally" className="data-[state=active]:bg-red-600 data-[state=active]:text-white"><Database className="h-4 w-4 mr-2" />Tally</TabsTrigger>
                            </>
                        ) : (
                            <>
                                <TabsTrigger value="settings" className="data-[state=active]:bg-red-600 data-[state=active]:text-white"><Settings className="h-4 w-4 mr-2" />Settings</TabsTrigger>
                                <TabsTrigger value="payment" className="data-[state=active]:bg-red-600 data-[state=active]:text-white"><Receipt className="h-4 w-4 mr-2" />Record Payment</TabsTrigger>
                            </>
                        )}
                    </TabsList>

                    {isFirm && <TabsContent value="plan" className="mt-4"><FirmPlanPanel firm={{ id: firm.id, name: firm.name }} onChanged={onSubmit} /></TabsContent>}

                    {isFirm && (
                        <TabsContent value="tally">
                            <div className="mt-4 space-y-2">
                                <Label className="text-white">Tally connection</Label>
                                <p className="text-xs text-gray-400">The Tally Connector on this firm&apos;s Tally PC sends its sales bills here. A company you import is added to the collections below.</p>
                                <TallyConnectionPanel
                                    endpoint={`/api/master-admin/firms/${firm.id}/tally-connection`}
                                    onImported={(collection) => { tally.add(collection); onSubmit(); }}
                                />
                            </div>
                            <form onSubmit={handleTallySubmit} className="space-y-4 mt-6 max-w-lg">
                                <div className="space-y-2">
                                    <Label className="text-white">Tally collections this firm can read</Label>
                                    <p className="text-xs text-gray-400">Tally Billing itself is switched on or off under Plan and features.</p>
                                    <TallyPicker t={tally} />
                                </div>
                                <Button type="submit" disabled={loading} className="bg-red-600 hover:bg-red-700 text-white">{loading ? <Loader2 className="animate-spin h-4 w-4" /> : "Save Tally collections"}</Button>
                            </form>
                        </TabsContent>
                    )}

                    {!isFirm && (
                        <TabsContent value="settings">
                            <form onSubmit={handleSettingsSubmit} className="space-y-4 mt-4">
                                <div className="space-y-2"><Label htmlFor="sc-exp" className="text-white">Expiry Date</Label><Input id="sc-exp" type="date" value={expiryDateString} onChange={(e) => setExpiryDateString(e.target.value)} className={inputCls} /><p className="text-xs text-gray-400">Leave empty for no end date. A service center is never locked out by this date, and no staff are switched off.</p></div>
                                <div className="space-y-2 pt-2 border-t border-gray-700"><Label className="text-white">Tally Access</Label><TallyPicker t={tally} /></div>
                                <Button type="submit" disabled={loading} className="w-full bg-red-600 hover:bg-red-700 text-white mt-4">{loading ? <Loader2 className="animate-spin h-4 w-4" /> : "Save Settings"}</Button>
                            </form>
                        </TabsContent>
                    )}

                    <TabsContent value="payment">{paymentTab}</TabsContent>
                </Tabs>
            </DialogContent>
        </Dialog>
    );
}
