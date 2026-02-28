"use client"

import { useState } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/hooks/use-toast"
import { Loader2, KeyRound, CheckCircle } from "lucide-react"

interface CloseOnSiteRequestModalProps {
    request: any;
    onClose: () => void;
    onSubmit: () => void;
}

export function CloseOnSiteRequestModal({ request, onClose, onSubmit }: CloseOnSiteRequestModalProps) {
    const { toast } = useToast();
    const [loading, setLoading] = useState(false);
    const [otpSent, setOtpSent] = useState(false);
    
    const [formData, setFormData] = useState({
        faultyParts: "",
        replacedParts: "",
        serviceCharge: "",
        otp: ""
    });

    const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        setFormData({ ...formData, [e.target.name]: e.target.value });
    };

    const handleSendOtp = async () => {
        setLoading(true);
        try {
            const res = await fetch(`/api/on-site/requests/${request._id}/otp`, { method: "POST" });
            if (res.ok) {
                setOtpSent(true);
                toast({ title: "OTP Sent", description: "OTP has been sent to the customer's WhatsApp." });
            } else {
                const data = await res.json();
                toast({ title: "Error", description: data.error || "Failed to send OTP", variant: "destructive" });
            }
        } catch (error) {
            toast({ title: "Error", description: "Network error", variant: "destructive" });
        } finally {
            setLoading(false);
        }
    };

    const handleCloseJob = async () => {
        if (!formData.otp || formData.otp.length !== 6) {
            toast({ title: "Validation Error", description: "Please enter a valid 6-digit OTP.", variant: "destructive" });
            return;
        }

        setLoading(true);
        try {
            const res = await fetch(`/api/on-site/requests/${request._id}/close`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(formData)
            });

            if (res.ok) {
                toast({ title: "Job Closed Successfully", description: "The Field Service Report has been generated." });
                onSubmit();
            } else {
                const data = await res.json();
                toast({ title: "Closure Failed", description: data.error || "Failed to close job.", variant: "destructive" });
            }
        } catch (error) {
            toast({ title: "Error", description: "Network error", variant: "destructive" });
        } finally {
            setLoading(false);
        }
    };

    return (
        <Dialog open={true} onOpenChange={onClose}>
            <DialogContent className="sm:max-w-[425px] bg-gray-900 text-white border-gray-800">
                <DialogHeader>
                    <DialogTitle>Complete Service Job</DialogTitle>
                    <DialogDescription className="text-gray-400">
                        Fill in the service details. You must verify closure via OTP with the customer.
                    </DialogDescription>
                </DialogHeader>
                
                <div className="grid gap-4 py-4">
                    <div className="grid gap-2">
                        <Label htmlFor="faultyParts" className="text-gray-300">Faulty Parts (Optional)</Label>
                        <Textarea id="faultyParts" name="faultyParts" value={formData.faultyParts} onChange={handleChange} className="bg-gray-800 border-gray-700 text-white h-16" placeholder="List any faulty parts found..." />
                    </div>
                    
                    <div className="grid gap-2">
                        <Label htmlFor="replacedParts" className="text-gray-300">Replaced Parts (Optional)</Label>
                        <Textarea id="replacedParts" name="replacedParts" value={formData.replacedParts} onChange={handleChange} className="bg-gray-800 border-gray-700 text-white h-16" placeholder="List any parts replaced..." />
                    </div>

                    <div className="grid gap-2">
                        <Label htmlFor="serviceCharge" className="text-gray-300">Total Service Charge (Rs.)</Label>
                        <Input id="serviceCharge" name="serviceCharge" type="number" value={formData.serviceCharge} onChange={handleChange} className="bg-gray-800 border-gray-700 text-white" placeholder="0" />
                    </div>

                    <div className="pt-2 border-t border-gray-800">
                        {!otpSent ? (
                            <Button onClick={handleSendOtp} disabled={loading} className="w-full bg-blue-600 hover:bg-blue-700">
                                {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                <KeyRound className="mr-2 h-4 w-4" /> Generate Customer OTP
                            </Button>
                        ) : (
                            <div className="space-y-3">
                                <div className="grid gap-2">
                                    <Label htmlFor="otp" className="text-green-400">Enter 6-Digit OTP from Customer</Label>
                                    <Input id="otp" name="otp" type="text" maxLength={6} value={formData.otp} onChange={handleChange} className="bg-gray-800 border-green-800 text-white text-center tracking-[0.5em] font-mono text-lg" placeholder="------" />
                                </div>
                                <Button onClick={handleCloseJob} disabled={loading} className="w-full bg-green-600 hover:bg-green-700">
                                    {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                    <CheckCircle className="mr-2 h-4 w-4" /> Verify & Close Job
                                </Button>
                            </div>
                        )}
                    </div>
                </div>
            </DialogContent>
        </Dialog>
    );
}