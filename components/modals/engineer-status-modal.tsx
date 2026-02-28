"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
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
    const [notes, setNotes] = useState("");
    const [loading, setLoading] = useState(false);

    // Human readable status
    const statusLabel = newStatus.replace(/_/g, ' ').toUpperCase();
    const isHold = newStatus === 'on_hold';

    const handleUpdate = async () => {
        if (isHold && !notes.trim()) {
            toast({ title: "Required", description: "Please provide a reason for holding the request.", variant: "destructive" });
            return;
        }

        setLoading(true);
        try {
            const res = await fetch(`/api/on-site/requests/${request._id}/status`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ status: newStatus, notes })
            });

            if (!res.ok) throw new Error("Failed to update status.");

            toast({ title: "Updated", description: `Status changed to ${statusLabel}` });
            onSubmit();
        } catch (error: any) {
            toast({ title: "Error", description: error.message, variant: "destructive" });
        } finally {
            setLoading(false);
        }
    };

    return (
        <Dialog open={true} onOpenChange={onClose}>
            <DialogContent className="bg-gray-800 text-white border-gray-700">
                <DialogHeader>
                    <DialogTitle>Update Status: {statusLabel}</DialogTitle>
                </DialogHeader>
                <div className="space-y-4 py-2">
                    <p className="text-sm text-gray-300">
                        {isHold ? "Please specify why you are putting this request on hold (e.g., waiting for parts)." : "Add any optional notes for this update."}
                    </p>
                    <Textarea 
                        placeholder={isHold ? "Reason for hold..." : "Notes (optional)..."} 
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        className="bg-gray-700 border-gray-600"
                    />
                </div>
                <DialogFooter>
                    <Button variant="ghost" onClick={onClose}>Cancel</Button>
                    <Button onClick={handleUpdate} disabled={loading} className={isHold ? "bg-yellow-600 hover:bg-yellow-700" : "bg-blue-600 hover:bg-blue-700"}>
                        {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : "Update Status"}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}