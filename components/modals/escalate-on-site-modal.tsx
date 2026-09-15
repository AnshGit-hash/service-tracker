"use client"

import { useState } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import { useToast } from "@/hooks/use-toast"
import { Loader2, ArrowUpRight } from "lucide-react"

interface EscalateOnSiteModalProps {
    request: any;
    onClose: () => void;
    onSubmit: () => void;
}

export function EscalateOnSiteModal({ request, onClose, onSubmit }: EscalateOnSiteModalProps) {
    const { toast } = useToast();
    const [reason, setReason] = useState("");
    const [notes, setNotes] = useState("");
    const [escalating, setEscalating] = useState(false);

    const handleEscalate = async () => {
        if (!reason.trim()) {
            toast({ title: "Validation Error", description: "Please provide an escalation reason.", variant: "destructive" });
            return;
        }

        setEscalating(true);
        try {
            const res = await fetch(`/api/on-site/requests/${request._id}/escalate`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ reason, notes }),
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
            setEscalating(false);
        }
    };

    return (
        <Dialog open={true} onOpenChange={onClose}>
            <DialogContent className="sm:max-w-[480px] bg-gray-900 text-white border-gray-800 shadow-2xl">
                <DialogHeader>
                    <DialogTitle className="text-xl text-white flex items-center gap-2">
                        <ArrowUpRight className="h-5 w-5 text-orange-400" />
                        Escalate To RMA
                    </DialogTitle>
                    <DialogDescription className="text-gray-400">
                        This can&apos;t be resolved on-site — hand ticket <strong className="text-white">{request.ticketId}</strong> off
                        to the workshop for a full RMA service case. The customer will be notified with the new RMA code.
                    </DialogDescription>
                </DialogHeader>

                <div className="grid gap-4 py-2">
                    <div className="grid gap-2">
                        <Label htmlFor="escalationReason" className="text-gray-300">Reason *</Label>
                        <Textarea
                            id="escalationReason"
                            value={reason}
                            onChange={(e) => setReason(e.target.value)}
                            className="bg-gray-800 border-gray-700 text-white h-20"
                            placeholder="Why this issue must be escalated to workshop/RMA..."
                        />
                    </div>
                    <div className="grid gap-2">
                        <Label htmlFor="escalationNotes" className="text-gray-300">Notes (optional)</Label>
                        <Textarea
                            id="escalationNotes"
                            value={notes}
                            onChange={(e) => setNotes(e.target.value)}
                            className="bg-gray-800 border-gray-700 text-white h-20"
                            placeholder="Anything the workshop should know..."
                        />
                    </div>
                </div>

                <DialogFooter>
                    <Button type="button" variant="outline" onClick={onClose} disabled={escalating} className="border-gray-700 bg-transparent text-white hover:bg-gray-800">
                        Cancel
                    </Button>
                    <Button onClick={handleEscalate} disabled={escalating} className="bg-orange-600 hover:bg-orange-700 text-white">
                        {escalating && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                        Escalate To RMA
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
