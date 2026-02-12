"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog"
import { useToast } from "@/hooks/use-toast"
import { Loader2, Send } from "lucide-react"

interface CloseOnSiteRequestModalProps {
    request: any;
    onClose: () => void;
    onSubmit: () => void;
}

export function CloseOnSiteRequestModal({ request, onClose, onSubmit }: CloseOnSiteRequestModalProps) {
    const { toast } = useToast();
    const [step, setStep] = useState(1); // 1: Details, 2: OTP
    const [loading, setLoading] = useState(false);
    
    const [formData, setFormData] = useState({
        faultyParts: "",
        replacedParts: "",
        serviceCharge: "",
        otp: ""
    });

    const sendOtp = async () => {
        setLoading(true);
        try {
            const res = await fetch(`/api/on-site/requests/${request._id}/otp`, { method: "POST" });
            if (!res.ok) throw new Error("Failed to send OTP.");
            toast({ title: "OTP Sent", description: "Ask the customer for the code sent to their WhatsApp." });
            setStep(2);
        } catch (e: any) {
            toast({ title: "Error", description: e.message, variant: "destructive" });
        } finally {
            setLoading(false);
        }
    };

    const handleClose = async () => {
        setLoading(true);
        try {
            const res = await fetch(`/api/on-site/requests/${request._id}/close`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(formData)
            });
            
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "Failed to verify OTP and close request.");

            toast({ title: "Success", description: "Request Closed Successfully." });
            onSubmit();
        } catch (e: any) {
            toast({ title: "Closure Failed", description: e.message, variant: "destructive" });
        } finally {
            setLoading(false);
        }
    };

    return (
        <Dialog open={true} onOpenChange={onClose}>
            <DialogContent className="bg-gray-800 text-white border-gray-700 sm:max-w-[500px]">
                <DialogHeader>
                    <DialogTitle>Close Request {request.ticketId}</DialogTitle>
                    <DialogDescription className="text-gray-400">
                        {step === 1 ? "Enter resolution details." : "Verify Customer OTP to finalize."}
                    </DialogDescription>
                </DialogHeader>

                {step === 1 && (
                    <div className="space-y-4">
                        <div className="space-y-2">
                            <Label>Faulty Parts Found</Label>
                            <Textarea 
                                value={formData.faultyParts} 
                                onChange={(e) => setFormData({...formData, faultyParts: e.target.value})} 
                                placeholder="Describe damaged components..."
                                className="bg-gray-700 border-gray-600"
                            />
                        </div>
                        <div className="space-y-2">
                            <Label>Parts Replaced / Action Taken</Label>
                            <Textarea 
                                value={formData.replacedParts} 
                                onChange={(e) => setFormData({...formData, replacedParts: e.target.value})} 
                                placeholder="What did you change or fix?"
                                className="bg-gray-700 border-gray-600"
                            />
                        </div>
                        <div className="space-y-2">
                            <Label>Service Charge (Optional)</Label>
                            <Input 
                                type="number" 
                                value={formData.serviceCharge} 
                                onChange={(e) => setFormData({...formData, serviceCharge: e.target.value})} 
                                placeholder="0.00"
                                className="bg-gray-700 border-gray-600"
                            />
                        </div>
                    </div>
                )}

                {step === 2 && (
                    <div className="space-y-4 py-4">
                        <div className="bg-blue-900/30 p-4 rounded-md text-sm text-blue-200">
                            An OTP has been sent to the customer's WhatsApp ({request.customerDetails.phone}). 
                            Please enter it below to confirm you are on-site and the job is done.
                        </div>
                        <div className="space-y-2">
                            <Label>Enter OTP</Label>
                            <Input 
                                value={formData.otp} 
                                onChange={(e) => setFormData({...formData, otp: e.target.value})} 
                                placeholder="6-digit code"
                                className="bg-gray-700 border-gray-600 text-center text-2xl tracking-widest"
                                maxLength={6}
                            />
                        </div>
                    </div>
                )}

                <DialogFooter>
                    <Button variant="ghost" onClick={onClose} disabled={loading}>Cancel</Button>
                    {step === 1 ? (
                        <Button onClick={sendOtp} disabled={loading || !formData.replacedParts} className="bg-blue-600 hover:bg-blue-700">
                            {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <><Send className="mr-2 h-4 w-4"/> Request OTP</>}
                        </Button>
                    ) : (
                        <Button onClick={handleClose} disabled={loading || formData.otp.length < 6} className="bg-green-600 hover:bg-green-700">
                            {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : "Verify & Close"}
                        </Button>
                    )}
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}