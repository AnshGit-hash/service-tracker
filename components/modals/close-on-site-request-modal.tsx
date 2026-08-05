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
    allowOtpBypass?: boolean;
}

export function CloseOnSiteRequestModal({ request, onClose, onSubmit, allowOtpBypass = false }: CloseOnSiteRequestModalProps) {
    const { toast } = useToast();
    const [sendingOtp, setSendingOtp] = useState(false);
    const [closing, setClosing] = useState(false);
    const [isEscalating, setIsEscalating] = useState(false);
    const [otpSent, setOtpSent] = useState(false);

    const [formData, setFormData] = useState({
        faultyParts: "",
        replacedParts: "",
        serviceCharge: "",
        otp: "",
        resolutionSummary: "",
        followUpRequired: false,
        followUpNotes: "",
        escalationReason: "",
        escalationNotes: "",
    });

    const busy = sendingOtp || closing || isEscalating;

    const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        const target = e.target as HTMLInputElement;
        const value = target.type === "checkbox" ? target.checked : target.value;
        setFormData({ ...formData, [target.name]: value });
    };

    const handleSendOtp = async () => {
        setSendingOtp(true);
        try {
            const res = await fetch(`/api/on-site/requests/${request._id}/otp`, { method: "POST" });
            const data = await res.json().catch(() => ({}));
            if (res.ok) {
                setOtpSent(true);
                toast({ title: "OTP Sent", description: "OTP has been sent to the customer's WhatsApp." });
            } else {
                toast({ title: "Error", description: data.error || "Failed to send OTP", variant: "destructive" });
            }
        } catch (error) {
            toast({ title: "Error", description: "Network error", variant: "destructive" });
        } finally {
            setSendingOtp(false);
        }
    };

    const handleCloseJob = async (bypassOtp = false) => {
        if (!bypassOtp && (!formData.otp || formData.otp.length !== 6)) {
            toast({ title: "Validation Error", description: "Please enter a valid 6-digit OTP.", variant: "destructive" });
            return;
        }

        setClosing(true);
        try {
            const res = await fetch(`/api/on-site/requests/${request._id}/close`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    ...formData,
                    otp: bypassOtp ? "" : formData.otp,
                    bypassOtp,
                })
            });

            const data = await res.json().catch(() => ({}));

            if (res.ok) {
                if (data.notificationSent) {
                    toast({
                        title: "Job Closed Successfully",
                        description: "Field Service Report generated and customer notified on WhatsApp.",
                    });
                } else {
                    toast({
                        title: "Job Closed Successfully",
                        description: data.notificationReason
                            || (data.fsrUrl
                                ? "FSR generated, but WhatsApp notification was not sent."
                                : "Job closed, but FSR/WhatsApp notification may be incomplete."),
                    });
                }
                onSubmit();
            } else {
                toast({ title: "Closure Failed", description: data.error || "Failed to close job.", variant: "destructive" });
            }
        } catch (error) {
            toast({ title: "Error", description: "Network error", variant: "destructive" });
        } finally {
            setClosing(false);
        }
    };

    const handleEscalate = async () => {
        if (!formData.escalationReason.trim()) {
            toast({ title: "Validation Error", description: "Please provide an escalation reason.", variant: "destructive" });
            return;
        }

        setIsEscalating(true);
        try {
            const res = await fetch(`/api/on-site/requests/${request._id}/escalate`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    reason: formData.escalationReason,
                    notes: formData.escalationNotes,
                })
            });

            const data = await res.json().catch(() => ({}));

            if (res.ok) {
                toast({
                    title: "Escalated to RMA",
                    description: data.notificationSent
                        ? `Escalation created with code ${data.escalationCode}. Customer notified.`
                        : `Escalation created with code ${data.escalationCode}.${data.notificationReason ? ` ${data.notificationReason}` : " WhatsApp was not sent."}`,
                });
                onSubmit();
            } else {
                toast({ title: "Escalation Failed", description: data.error || "Failed to escalate request.", variant: "destructive" });
            }
        } catch (error) {
            toast({ title: "Error", description: "Network error", variant: "destructive" });
        } finally {
            setIsEscalating(false);
        }
    };

    return (
        <Dialog open={true} onOpenChange={onClose}>
            <DialogContent className="sm:max-w-[560px] max-h-[90vh] overflow-y-auto bg-gray-900 text-white border-gray-800 shadow-2xl">
                <DialogHeader>
                    <DialogTitle className="text-xl text-white">Complete Service Job</DialogTitle>
                    <DialogDescription className="text-gray-400">
                        Fill in the service details for ticket <strong className="text-white">{request.ticketId}</strong>.
                        Verify closure via OTP with the customer.
                        {allowOtpBypass ? " Firm admins may also close directly when OTP is not possible." : ""}
                    </DialogDescription>
                </DialogHeader>

                <div className="grid gap-4 py-4">
                    <div className="text-sm font-medium text-gray-200">Service Details</div>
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
                    <div className="grid gap-2">
                        <Label htmlFor="resolutionSummary" className="text-gray-300">Resolution Summary</Label>
                        <Textarea id="resolutionSummary" name="resolutionSummary" value={formData.resolutionSummary} onChange={handleChange} className="bg-gray-800 border-gray-700 text-white h-16" placeholder="Summarize the work completed on-site..." />
                    </div>
                    <div className="flex items-center gap-2">
                        <input
                            id="followUpRequired"
                            name="followUpRequired"
                            type="checkbox"
                            checked={formData.followUpRequired}
                            onChange={handleChange}
                            className="h-4 w-4"
                        />
                        <Label htmlFor="followUpRequired" className="text-gray-300">Follow-up required</Label>
                    </div>
                    {formData.followUpRequired && (
                        <div className="grid gap-2">
                            <Label htmlFor="followUpNotes" className="text-gray-300">Follow-up Notes</Label>
                            <Textarea id="followUpNotes" name="followUpNotes" value={formData.followUpNotes} onChange={handleChange} className="bg-gray-800 border-gray-700 text-white h-16" placeholder="Mention pending work or revisit requirements..." />
                        </div>
                    )}

                    <div className="pt-2 border-t border-gray-800 space-y-3">
                        <div className="text-sm font-medium text-gray-200">Customer OTP Closure</div>
                        {!otpSent ? (
                            <Button onClick={handleSendOtp} disabled={busy} className="w-full bg-blue-600 hover:bg-blue-700">
                                {sendingOtp && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                <KeyRound className="mr-2 h-4 w-4" /> Generate Customer OTP
                            </Button>
                        ) : (
                            <div className="space-y-3">
                                <div className="grid gap-2">
                                    <Label htmlFor="otp" className="text-green-400">Enter 6-Digit OTP from Customer</Label>
                                    <Input id="otp" name="otp" type="text" maxLength={6} value={formData.otp} onChange={handleChange} className="bg-gray-800 border-green-800 text-white text-center tracking-[0.5em] font-mono text-lg" placeholder="------" />
                                </div>
                                <Button onClick={() => handleCloseJob(false)} disabled={busy} className="w-full bg-green-600 hover:bg-green-700">
                                    {closing && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                    <CheckCircle className="mr-2 h-4 w-4" /> Verify & Close Job
                                </Button>
                                <Button onClick={handleSendOtp} disabled={busy} variant="outline" className="w-full border-gray-700 bg-transparent text-white hover:bg-gray-800">
                                    {sendingOtp && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                    Resend OTP
                                </Button>
                            </div>
                        )}
                        {allowOtpBypass && (
                            <Button
                                onClick={() => handleCloseJob(true)}
                                disabled={busy}
                                variant="outline"
                                className="w-full border-emerald-700 bg-emerald-950/40 text-emerald-300 hover:bg-emerald-900/60"
                            >
                                {closing && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                Close Directly Without OTP
                            </Button>
                        )}
                    </div>

                    <div className="pt-4 border-t border-gray-800 space-y-3">
                        <div className="text-sm font-medium text-orange-400">Or Escalate To RMA</div>
                        <Textarea
                            id="escalationReason"
                            name="escalationReason"
                            value={formData.escalationReason}
                            onChange={handleChange}
                            className="bg-gray-800 border-gray-700 text-white h-16"
                            placeholder="Reason this issue must be escalated to workshop/RMA..."
                        />
                        <Textarea
                            id="escalationNotes"
                            name="escalationNotes"
                            value={formData.escalationNotes}
                            onChange={handleChange}
                            className="bg-gray-800 border-gray-700 text-white h-16"
                            placeholder="Optional escalation notes..."
                        />
                        <Button onClick={handleEscalate} disabled={busy} variant="outline" className="w-full border-orange-700 text-orange-400 bg-transparent hover:bg-orange-900/20">
                            {isEscalating && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                            Escalate To RMA
                        </Button>
                    </div>
                </div>

                <DialogFooter>
                    <Button type="button" variant="outline" onClick={onClose} disabled={busy} className="border-gray-700 bg-transparent text-white hover:bg-gray-800">
                        Cancel
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
