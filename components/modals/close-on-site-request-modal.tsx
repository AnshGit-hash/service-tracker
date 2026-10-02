"use client"

import { useState, useEffect } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/hooks/use-toast"
import { Loader2, KeyRound, CheckCircle, Camera } from "lucide-react"
import { useAuth } from "@/components/auth-provider"
import { computeOnSiteBilling, PAYMENT_MODE_LABELS, type PaymentMode } from "@/lib/utils/on-site-billing"
import { ONSITE_UPLOAD_TYPE } from "@/lib/utils/on-site-visit"
import { shrinkImage } from "@/lib/utils/shrink-image"
import { approvedDoa } from "@/lib/utils/on-site-doa"

interface CloseOnSiteRequestModalProps {
    request: any;
    onClose: () => void;
    onSubmit: () => void;
    allowOtpBypass?: boolean;
}

// Mirrors the server-side constants in lib/services/onSiteRequest.service.ts —
// purely to show staff an honest countdown/attempts-remaining; the server is the
// actual source of truth and enforces these independently.
const OTP_EXPIRY_MINUTES = 15;
const OTP_RESEND_COOLDOWN_SECONDS = 60;
const OTP_MAX_ATTEMPTS = 5;

function formatCountdown(totalSeconds: number): string {
    const m = Math.floor(totalSeconds / 60);
    const s = totalSeconds % 60;
    return `${m}:${String(s).padStart(2, "0")}`;
}

export function CloseOnSiteRequestModal({ request, onClose, onSubmit, allowOtpBypass = false }: CloseOnSiteRequestModalProps) {
    const { toast } = useToast();
    const { user } = useAuth();
    const isEngineer = user?.role === "engineer";
    // An approved DOA: the job closes by handing over the new unit, free of charge.
    const doa = approvedDoa<any>(request);
    const isDoa = !!doa;
    const [sendingOtp, setSendingOtp] = useState(false);
    const [closing, setClosing] = useState(false);
    const [otpSent, setOtpSent] = useState(false);
    const [otpGeneratedAt, setOtpGeneratedAt] = useState<number | null>(null);
    const [attemptsUsed, setAttemptsUsed] = useState(0);
    const [now, setNow] = useState(() => Date.now());

    const [formData, setFormData] = useState({
        faultyParts: "",
        replacedParts: "",
        serviceCharge: "",
        otp: "",
        resolutionSummary: "",
        followUpRequired: false,
        followUpNotes: "",
    });

    // How the customer paid (needed whenever something is due).
    const [payMode, setPayMode] = useState<PaymentMode>("cash");
    const [collected, setCollected] = useState<string | null>(null); // null = the full amount due
    const [payReference, setPayReference] = useState("");
    const [payNotes, setPayNotes] = useState("");
    const [screenshotUrl, setScreenshotUrl] = useState("");
    const [uploading, setUploading] = useState(false);

    // What is due, the same way the server works it out (the office's approved
    // amounts on a parts job, else the service charge).
    let billing: ReturnType<typeof computeOnSiteBilling> | null = null;
    let billingProblem: string | null = null;
    try {
        if (!isDoa) billing = computeOnSiteBilling(request, { serviceCharge: formData.serviceCharge, enforceWarranty: isEngineer });
    } catch (e: any) {
        billingProblem = e?.message || "Check the service charge.";
    }
    const due = billing?.amountDue ?? 0;
    const collectedValue = collected === null ? due : Number(collected);
    const warrantyDecision = billing?.warranty ?? null;
    const showChargeInput = !billing || billing.source !== "parts_quote"
    // An engineer can only charge an out-of-warranty product whose warranty was checked.
    const chargeAllowed = !isEngineer || warrantyDecision === "out_of_warranty";

    const busy = sendingOtp || closing || uploading;

    const uploadScreenshot = async (files: FileList | null) => {
        if (!files || files.length === 0) return;
        setUploading(true);
        try {
            const file = await shrinkImage(files[0]);
            const form = new FormData();
            form.append("file", file);
            form.append("type", ONSITE_UPLOAD_TYPE);
            const res = await fetch("/api/upload", { method: "POST", body: form });
            const data = await res.json().catch(() => ({}));
            if (res.ok && data.fileUrl) setScreenshotUrl(data.fileUrl);
            else toast({ title: "Upload failed", description: data.error || "Could not upload the screenshot.", variant: "destructive" });
        } finally {
            setUploading(false);
        }
    };

    useEffect(() => {
        if (!otpSent) return;
        const interval = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(interval);
    }, [otpSent]);

    const secondsSinceGenerated = otpGeneratedAt ? Math.floor((now - otpGeneratedAt) / 1000) : 0;
    const secondsUntilExpiry = Math.max(0, OTP_EXPIRY_MINUTES * 60 - secondsSinceGenerated);
    const secondsUntilResend = Math.max(0, OTP_RESEND_COOLDOWN_SECONDS - secondsSinceGenerated);
    const otpExpired = otpSent && secondsUntilExpiry <= 0;
    const attemptsRemaining = Math.max(0, OTP_MAX_ATTEMPTS - attemptsUsed);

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
                setOtpGeneratedAt(Date.now());
                setAttemptsUsed(0);
                setFormData(prev => ({ ...prev, otp: "" }));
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
        if (billingProblem) {
            toast({ title: "Check the charges", description: billingProblem, variant: "destructive" });
            return;
        }
        if (isEngineer && !isDoa && !formData.faultyParts.trim()) {
            toast({ title: "Validation Error", description: "Record what was damaged.", variant: "destructive" });
            return;
        }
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
                    // On a parts job the office's amounts are used; the server ignores anything typed here.
                    serviceCharge: !isDoa && showChargeInput && chargeAllowed ? formData.serviceCharge : "",
                    otp: bypassOtp ? "" : formData.otp,
                    bypassOtp,
                    ...(due > 0
                        ? {
                            payment: {
                                mode: payMode,
                                amountCollected: collectedValue,
                                reference: payReference,
                                notes: payNotes,
                                ...(payMode === "online" && screenshotUrl ? { screenshotUrl } : {}),
                            },
                        }
                        : {}),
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
                if (!bypassOtp && /invalid otp/i.test(data.error || "")) {
                    setAttemptsUsed(prev => prev + 1);
                }
                if (!bypassOtp && /attempt limit reached|expired/i.test(data.error || "")) {
                    setOtpSent(false);
                    setOtpGeneratedAt(null);
                    setAttemptsUsed(0);
                }
                toast({ title: "Closure Failed", description: data.error || "Failed to close job.", variant: "destructive" });
            }
        } catch (error) {
            toast({ title: "Error", description: "Network error", variant: "destructive" });
        } finally {
            setClosing(false);
        }
    };

    return (
        <Dialog open={true} onOpenChange={onClose}>
            <DialogContent className="sm:max-w-[560px] max-h-[90vh] overflow-y-auto bg-gray-900 text-white border-gray-800 shadow-2xl">
                <DialogHeader>
                    <DialogTitle className="text-xl text-white">{isDoa ? "Hand over the new unit" : "Complete Service Job"}</DialogTitle>
                    <DialogDescription className="text-gray-400">
                        Fill in the service details for ticket <strong className="text-white">{request.ticketId}</strong>.
                        Verify closure via OTP with the customer.
                        {allowOtpBypass ? " Firm admins may also close directly when OTP is not possible." : ""}
                    </DialogDescription>
                </DialogHeader>

                <div className="grid gap-4 py-4">
                    <div className="text-sm font-medium text-gray-200">Service Details</div>
                    {isDoa && (
                        <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-100 space-y-1">
                            <div className="font-medium">DOA: product beyond repair</div>
                            <div>Take the dead unit (serial {doa.faultySerialNumber}) and hand over {doa.replacement?.productName ?? "the new unit"}{doa.replacement?.modelNo ? ` (${doa.replacement.modelNo})` : ""}, serial <strong>{doa.replacement?.serialNumber}</strong>. No charge. The customer&apos;s OTP confirms the handover and closes the job.</div>
                        </div>
                    )}
                    {!isDoa && (<>
                    <div className="grid gap-2">
                        <Label htmlFor="faultyParts" className="text-gray-300">Damaged / Faulty Items{isEngineer ? " *" : " (Optional)"}</Label>
                        <Textarea id="faultyParts" name="faultyParts" value={formData.faultyParts} onChange={handleChange} className="bg-gray-800 border-gray-700 text-white h-16" placeholder="List what was damaged, one per line..." />
                    </div>

                    <div className="grid gap-2">
                        <Label htmlFor="replacedParts" className="text-gray-300">Replaced Parts (Optional)</Label>
                        <Textarea id="replacedParts" name="replacedParts" value={formData.replacedParts} onChange={handleChange} className="bg-gray-800 border-gray-700 text-white h-16" placeholder={billing?.parts.length ? billing.parts.map((p) => `${p.name}${p.quantity > 1 ? ` x${p.quantity}` : ""}`).join(", ") + " (filled in from the part request)" : "List any parts replaced..."} />
                    </div>

                    <div className="rounded-lg border border-gray-800 bg-gray-800/40 p-3 space-y-3">
                        <div className="text-sm font-medium text-gray-200">Charges</div>
                        {billing?.source === "parts_quote" ? (
                            <div className="grid grid-cols-3 gap-3 text-sm">
                                <div><div className="text-xs text-gray-400">Part cost</div><div>Rs. {billing.partsCost}</div></div>
                                <div><div className="text-xs text-gray-400">Service charge</div><div>Rs. {billing.serviceCharge}</div></div>
                                <div><div className="text-xs text-gray-400">To collect</div><div className="font-medium text-white">Rs. {billing.amountDue}</div></div>
                                <div className="col-span-3 text-xs text-gray-400">{warrantyDecision === "in_warranty" ? "In warranty: the office covered the cost." : "Set by the office when it approved the part."}</div>
                            </div>
                        ) : isEngineer && warrantyDecision === null ? (
                            <div className="text-sm text-gray-400">No charge for this visit. To charge the customer, check the warranty in the SmartCare app first.</div>
                        ) : isEngineer && warrantyDecision === "in_warranty" ? (
                            <div className="text-sm text-gray-400">In warranty: nothing to pay.</div>
                        ) : (
                            <div className="grid gap-2">
                                <Label htmlFor="serviceCharge" className="text-gray-300">Service Charge (Rs.)</Label>
                                <Input id="serviceCharge" name="serviceCharge" type="number" min="0" value={formData.serviceCharge} onChange={handleChange} className="bg-gray-800 border-gray-700 text-white" placeholder="0" />
                                {billingProblem && <div className="text-xs text-red-400">{billingProblem}</div>}
                            </div>
                        )}
                    </div>

                    {due > 0 && (
                        <div className="rounded-lg border border-gray-800 bg-gray-800/40 p-3 space-y-3">
                            <div className="text-sm font-medium text-gray-200">Payment · Rs. {due} due</div>
                            <div className="grid gap-2">
                                <Label className="text-gray-300">How was it paid?</Label>
                                <select className="bg-gray-800 border border-gray-700 text-white rounded-md px-3 py-2 text-sm" value={payMode} onChange={(e) => setPayMode(e.target.value as PaymentMode)}>
                                    {(Object.keys(PAYMENT_MODE_LABELS) as PaymentMode[]).map((m) => <option key={m} value={m}>{PAYMENT_MODE_LABELS[m]}</option>)}
                                </select>
                            </div>
                            <div className="grid gap-2">
                                <Label className="text-gray-300">Amount collected (Rs.)</Label>
                                <Input type="number" min="0" step="0.01" className="bg-gray-800 border-gray-700 text-white" value={collected === null ? String(due) : collected} onChange={(e) => setCollected(e.target.value)} />
                            </div>
                            {collectedValue < due && (
                                <div className="grid gap-2">
                                    <Label className="text-gray-300">Rs. {Math.round((due - collectedValue) * 100) / 100} still to be paid. Why wasn&apos;t the full amount collected? *</Label>
                                    <Textarea className="bg-gray-800 border-gray-700 text-white h-16" value={payNotes} onChange={(e) => setPayNotes(e.target.value)} />
                                </div>
                            )}
                            <div className="grid gap-2">
                                <Label className="text-gray-300">{payMode === "online" ? "Transaction / UPI reference (optional)" : "Receipt number (optional)"}</Label>
                                <Input className="bg-gray-800 border-gray-700 text-white" value={payReference} onChange={(e) => setPayReference(e.target.value)} />
                            </div>
                            {payMode === "online" && collectedValue > 0 && (
                                <div className="grid gap-2">
                                    <Label className="text-gray-300">Payment screenshot{isEngineer ? " *" : ""}</Label>
                                    <div className="flex items-center gap-3">
                                        <label className="inline-flex cursor-pointer items-center rounded-md border border-gray-700 px-3 py-2 text-sm hover:bg-gray-800">
                                            {uploading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Camera className="mr-2 h-4 w-4" />}
                                            {screenshotUrl ? "Replace" : "Add screenshot"}
                                            <input type="file" accept="image/*" className="hidden" disabled={busy} onChange={(e) => { uploadScreenshot(e.target.files); e.target.value = "" }} />
                                        </label>
                                        {screenshotUrl && (
                                            // eslint-disable-next-line @next/next/no-img-element
                                            <img src={screenshotUrl} alt="Payment screenshot" className="h-16 w-16 rounded-md object-cover border border-gray-700" />
                                        )}
                                    </div>
                                </div>
                            )}
                        </div>
                    )}
                    </>)}
                    <div className="grid gap-2">
                        <Label htmlFor="resolutionSummary" className="text-gray-300">Resolution Summary</Label>
                        <Textarea id="resolutionSummary" name="resolutionSummary" value={formData.resolutionSummary} onChange={handleChange} className="bg-gray-800 border-gray-700 text-white h-16" placeholder={isDoa ? "Anything to add about the handover (optional)..." : "Summarize the work completed on-site..."} />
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
                                <div className="flex items-center justify-between text-xs">
                                    <span className={otpExpired ? "text-red-400" : "text-gray-400"}>
                                        {otpExpired ? "OTP expired — resend to get a new one." : `Expires in ${formatCountdown(secondsUntilExpiry)}`}
                                    </span>
                                    <span className={attemptsRemaining <= 2 ? "text-amber-400" : "text-gray-400"}>
                                        {attemptsRemaining} attempt{attemptsRemaining === 1 ? "" : "s"} left
                                    </span>
                                </div>
                                <div className="grid gap-2">
                                    <Label htmlFor="otp" className="text-green-400">Enter 6-Digit OTP from Customer</Label>
                                    <Input id="otp" name="otp" type="text" maxLength={6} value={formData.otp} onChange={handleChange} disabled={otpExpired} className="bg-gray-800 border-green-800 text-white text-center tracking-[0.5em] font-mono text-lg" placeholder="------" />
                                </div>
                                <Button onClick={() => handleCloseJob(false)} disabled={busy || otpExpired} className="w-full bg-green-600 hover:bg-green-700">
                                    {closing && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                    <CheckCircle className="mr-2 h-4 w-4" /> Verify & Close Job
                                </Button>
                                <Button onClick={handleSendOtp} disabled={busy || secondsUntilResend > 0} variant="outline" className="w-full border-gray-700 bg-transparent text-white hover:bg-gray-800">
                                    {sendingOtp && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                    {secondsUntilResend > 0 ? `Resend OTP (${secondsUntilResend}s)` : "Resend OTP"}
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
