"use client"

import { useState } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useToast } from "@/hooks/use-toast"
import { Loader2 } from "lucide-react"

interface InstallationPaymentModalProps {
    installation: any;
    onClose: () => void;
    onSubmit: () => void;
}

const PAYMENT_MODES = [
    { value: "cash", label: "Cash" },
    { value: "upi", label: "UPI" },
    { value: "card", label: "Card" },
    { value: "bank_transfer", label: "Bank Transfer" },
    { value: "cheque", label: "Cheque" },
    { value: "other", label: "Other" },
];

export function InstallationPaymentModal({ installation, onClose, onSubmit }: InstallationPaymentModalProps) {
    const { toast } = useToast();
    const [loading, setLoading] = useState(false);
    const [amount, setAmount] = useState("");
    const [paymentMode, setPaymentMode] = useState("cash");
    const [paymentReference, setPaymentReference] = useState("");
    const [notes, setNotes] = useState("");

    const alreadyCollected = (installation.payments || []).reduce((sum: number, p: any) => sum + (p.amount || 0), 0);
    const totalCharge = installation.totalCharge || 0;

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const numericAmount = Number(amount);
        if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
            toast({ title: "Validation Error", description: "Enter a valid amount.", variant: "destructive" });
            return;
        }

        setLoading(true);
        try {
            const res = await fetch(`/api/installation/requests/${installation._id}/payment`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ amount: numericAmount, paymentMode, paymentReference, notes }),
            });
            const data = await res.json().catch(() => ({}));
            if (res.ok) {
                toast({ title: "Payment Recorded", description: `Rs. ${numericAmount.toFixed(2)} recorded.` });
                onSubmit();
            } else {
                toast({ title: "Error", description: data.error || "Failed to record payment.", variant: "destructive" });
            }
        } catch (error) {
            toast({ title: "Error", description: "Network error", variant: "destructive" });
        } finally {
            setLoading(false);
        }
    };

    return (
        <Dialog open={true} onOpenChange={onClose}>
            <DialogContent className="sm:max-w-[440px] bg-gray-900 text-white border-gray-800 shadow-2xl">
                <DialogHeader>
                    <DialogTitle className="text-xl text-white">Record Payment</DialogTitle>
                    <DialogDescription className="text-gray-400">
                        {installation.installationCode}
                        {totalCharge > 0 && ` — Rs. ${alreadyCollected.toFixed(2)} of Rs. ${totalCharge.toFixed(2)} collected so far.`}
                        {totalCharge === 0 && alreadyCollected > 0 && ` — Rs. ${alreadyCollected.toFixed(2)} collected so far.`}
                    </DialogDescription>
                </DialogHeader>

                <form onSubmit={handleSubmit} className="grid gap-4 py-2">
                    <div className="grid gap-2">
                        <Label htmlFor="amount" className="text-gray-300">Amount (Rs.) *</Label>
                        <Input id="amount" type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required className="bg-gray-800 border-gray-700 text-white" />
                    </div>
                    <div className="grid gap-2">
                        <Label className="text-gray-300">Payment Mode</Label>
                        <select value={paymentMode} onChange={(e) => setPaymentMode(e.target.value)} className="w-full h-10 rounded-md bg-gray-800 border border-gray-700 text-white px-3">
                            {PAYMENT_MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                        </select>
                    </div>
                    <div className="grid gap-2">
                        <Label htmlFor="paymentReference" className="text-gray-300">Reference (optional)</Label>
                        <Input id="paymentReference" value={paymentReference} onChange={(e) => setPaymentReference(e.target.value)} placeholder="UPI ref / txn id" className="bg-gray-800 border-gray-700 text-white" />
                    </div>
                    <div className="grid gap-2">
                        <Label htmlFor="notes" className="text-gray-300">Notes (optional)</Label>
                        <Input id="notes" value={notes} onChange={(e) => setNotes(e.target.value)} className="bg-gray-800 border-gray-700 text-white" />
                    </div>

                    <DialogFooter className="mt-2">
                        <Button type="button" variant="outline" onClick={onClose} disabled={loading} className="border-gray-700 bg-transparent text-white hover:bg-gray-800">Cancel</Button>
                        <Button type="submit" disabled={loading} className="bg-green-600 hover:bg-green-700 text-white">
                            {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                            Record Payment
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
