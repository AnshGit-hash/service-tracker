"use client"

import { useState } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import { useToast } from "@/hooks/use-toast"
import { Loader2 } from "lucide-react"

interface EngineerStatusModalProps {
    request: any;
    newStatus: string;
    onClose: () => void;
    onSubmit: () => void;
}

export function EngineerStatusModal({ request, newStatus, onClose, onSubmit }: EngineerStatusModalProps) {
    const { toast } = useToast();
    const [loading, setLoading] = useState(false);
    const [notes, setNotes] = useState("");
    const [holdReason, setHoldReason] = useState("");

    const formatStatus = (s: string) => s.replace(/_/g, " ").toUpperCase();

    const handleUpdateStatus = async () => {
        if (newStatus === "on_hold" && !holdReason.trim()) {
            toast({ title: "Validation Error", description: "Hold reason is required.", variant: "destructive" });
            return;
        }

        setLoading(true);
        try {
            const res = await fetch(`/api/on-site/requests/${request._id}/status`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ status: newStatus, notes, holdReason })
            });

            if (res.ok) {
                toast({ title: "Status Updated", description: `Job is now ${formatStatus(newStatus)}.` });
                onSubmit();
            } else {
                const data = await res.json();
                toast({ title: "Error", description: data.error || "Failed to update status", variant: "destructive" });
            }
        } catch (error) {
            toast({ title: "Error", description: "Network error", variant: "destructive" });
        } finally {
            setLoading(false);
        }
    };

    return (
        <Dialog open={true} onOpenChange={onClose}>
            <DialogContent className="sm:max-w-[460px] bg-gray-900 text-white border-gray-800 shadow-2xl">
                <DialogHeader>
                    <DialogTitle className="text-xl text-white">Update Job Status</DialogTitle>
                    <DialogDescription className="text-gray-400">
                        You are changing the status to <strong className="text-white">{formatStatus(newStatus)}</strong>.
                    </DialogDescription>
                </DialogHeader>
                <div className="grid gap-4 py-4">
                    {newStatus === "on_hold" && (
                        <div className="grid gap-2">
                            <Label htmlFor="holdReason" className="text-gray-300">Hold Reason</Label>
                            <Textarea
                                id="holdReason"
                                placeholder="Explain why this visit is being put on hold..."
                                className="bg-gray-800 border-gray-700 text-white"
                                value={holdReason}
                                onChange={(e) => setHoldReason(e.target.value)}
                            />
                        </div>
                    )}
                    <div className="grid gap-2">
                        <Label htmlFor="notes" className="text-gray-300">Notes / Remarks (Optional)</Label>
                        <Textarea 
                            id="notes" 
                            placeholder="Add any relevant notes here..." 
                            className="bg-gray-800 border-gray-700 text-white"
                            value={notes}
                            onChange={(e) => setNotes(e.target.value)}
                        />
                    </div>
                </div>
                <DialogFooter>
                    <Button variant="outline" onClick={onClose} disabled={loading} className="border-gray-700 bg-transparent hover:bg-gray-800 text-white">
                        Cancel
                    </Button>
                    <Button onClick={handleUpdateStatus} disabled={loading} className="bg-blue-600 hover:bg-blue-700 text-white">
                        {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                        Confirm Update
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
